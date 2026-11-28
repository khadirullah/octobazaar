using Npgsql;
using Octobazaar.Payments.Cards;

namespace Octobazaar.Payments.Data;

public static class TokenStatus
{
    public const string OtpRequired = "OTP_REQUIRED";
    public const string Active = "ACTIVE";
    public const string Used = "USED";
}

public sealed record CardToken(
    string Token,
    string UserId,
    string CardBrand,
    string CardLast4,
    CardBehaviour Behaviour,
    string Status,
    string? OtpHash,
    DateTimeOffset? OtpExpiresAt,
    int OtpAttempts,
    DateTimeOffset? OtpSentAt,
    DateTimeOffset CreatedAt)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);

    public bool IsExpired(DateTimeOffset now) => now >= CreatedAt + Lifetime;
}

public sealed class CardTokenStore(NpgsqlDataSource dataSource)
{
    private const string Columns =
        "token, user_id, card_brand, card_last4, behaviour, status, otp_hash, otp_expires_at, otp_attempts, otp_sent_at, created_at";

    public async Task CreateAsync(CardToken token, int expMonth, int expYear, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand("""
            INSERT INTO card_tokens
                (token, user_id, card_brand, card_last4, exp_month, exp_year, behaviour, status,
                 otp_hash, otp_expires_at, otp_attempts, otp_sent_at, created_at)
            VALUES
                (@token, @userId, @brand, @last4, @expMonth, @expYear, @behaviour, @status,
                 @otpHash, @otpExpiresAt, 0, @otpSentAt, @createdAt)
            """);
        command.Parameters.AddWithValue("token", token.Token);
        command.Parameters.AddWithValue("userId", token.UserId);
        command.Parameters.AddWithValue("brand", token.CardBrand);
        command.Parameters.AddWithValue("last4", token.CardLast4);
        command.Parameters.AddWithValue("expMonth", expMonth);
        command.Parameters.AddWithValue("expYear", expYear);
        command.Parameters.AddWithValue("behaviour", token.Behaviour.ToString());
        command.Parameters.AddWithValue("status", token.Status);
        command.Parameters.AddWithValue("otpHash", (object?)token.OtpHash ?? DBNull.Value);
        command.Parameters.AddWithValue("otpExpiresAt", (object?)token.OtpExpiresAt ?? DBNull.Value);
        command.Parameters.AddWithValue("otpSentAt", (object?)token.OtpSentAt ?? DBNull.Value);
        command.Parameters.AddWithValue("createdAt", token.CreatedAt);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<CardToken?> FindAsync(string token, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand($"SELECT {Columns} FROM card_tokens WHERE token = @token");
        command.Parameters.AddWithValue("token", token);
        return await ReadOne(command, cancellationToken);
    }

    // Locks the row until the transaction ends, so two charges cannot use one token.
    public static async Task<CardToken?> FindForUpdateAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, string token, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand($"SELECT {Columns} FROM card_tokens WHERE token = @token FOR UPDATE", connection, transaction);
        command.Parameters.AddWithValue("token", token);
        return await ReadOne(command, cancellationToken);
    }

    public static async Task MarkUsedAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, string token, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(
            "UPDATE card_tokens SET status = @status, used_at = now() WHERE token = @token", connection, transaction);
        command.Parameters.AddWithValue("status", TokenStatus.Used);
        command.Parameters.AddWithValue("token", token);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    // A new code replaces the old one and resets the wrong-try count.
    public async Task SaveNewOtpAsync(string token, string otpHash, DateTimeOffset expiresAt, DateTimeOffset sentAt, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand("""
            UPDATE card_tokens
            SET otp_hash = @hash, otp_expires_at = @expiresAt, otp_sent_at = @sentAt, otp_attempts = 0
            WHERE token = @token
            """);
        command.Parameters.AddWithValue("hash", otpHash);
        command.Parameters.AddWithValue("expiresAt", expiresAt);
        command.Parameters.AddWithValue("sentAt", sentAt);
        command.Parameters.AddWithValue("token", token);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task CountWrongOtpAsync(string token, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand("UPDATE card_tokens SET otp_attempts = otp_attempts + 1 WHERE token = @token");
        command.Parameters.AddWithValue("token", token);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    // The code worked. Clear it so it cannot be used again, and let the token pay.
    public async Task ActivateAsync(string token, CancellationToken cancellationToken)
    {
        await using var command = dataSource.CreateCommand("""
            UPDATE card_tokens
            SET status = @status, otp_hash = NULL, otp_expires_at = NULL
            WHERE token = @token
            """);
        command.Parameters.AddWithValue("status", TokenStatus.Active);
        command.Parameters.AddWithValue("token", token);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task<CardToken?> ReadOne(NpgsqlCommand command, CancellationToken cancellationToken)
    {
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }
        return new CardToken(
            Token: reader.GetString(0),
            UserId: reader.GetString(1),
            CardBrand: reader.GetString(2),
            CardLast4: reader.GetString(3),
            Behaviour: Enum.Parse<CardBehaviour>(reader.GetString(4)),
            Status: reader.GetString(5),
            OtpHash: reader.IsDBNull(6) ? null : reader.GetString(6),
            OtpExpiresAt: reader.IsDBNull(7) ? null : reader.GetFieldValue<DateTimeOffset>(7),
            OtpAttempts: reader.GetInt32(8),
            OtpSentAt: reader.IsDBNull(9) ? null : reader.GetFieldValue<DateTimeOffset>(9),
            CreatedAt: reader.GetFieldValue<DateTimeOffset>(10));
    }
}
