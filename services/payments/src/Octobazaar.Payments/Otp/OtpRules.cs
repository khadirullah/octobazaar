using System.Security.Cryptography;
using System.Text;

namespace Octobazaar.Payments.Otp;

public enum OtpResult
{
    Correct,
    Wrong,
    Expired,
    TooManyTries,
    NoCode,
}

// What the database holds about the current code for one card token.
public sealed record OtpState(string? CodeHash, DateTimeOffset? ExpiresAt, int Attempts);

// The same OTP rules the users service follows.
public static class OtpRules
{
    public const int CodeLength = 6;
    public const int MaxAttempts = 5;
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan ResendGap = TimeSpan.FromSeconds(60);

    public static string NewCode() => RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");

    // The database stores only this hash. The key is a server secret and the
    // token is mixed in, so the same code on two tokens gives two different hashes.
    public static string Hash(string code, string token, string key)
    {
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(key));
        var hash = hmac.ComputeHash(Encoding.UTF8.GetBytes($"{token}:{code}"));
        return Convert.ToHexString(hash);
    }

    public static OtpResult Check(OtpState state, string? enteredCode, string token, string key, DateTimeOffset now)
    {
        if (state.CodeHash is null || state.ExpiresAt is null)
        {
            return OtpResult.NoCode;
        }
        if (state.Attempts >= MaxAttempts)
        {
            return OtpResult.TooManyTries;
        }
        if (now >= state.ExpiresAt.Value)
        {
            return OtpResult.Expired;
        }
        if (enteredCode is null || enteredCode.Length != CodeLength || !enteredCode.All(char.IsAsciiDigit))
        {
            return OtpResult.Wrong;
        }

        var enteredHash = Encoding.UTF8.GetBytes(Hash(enteredCode, token, key));
        var storedHash = Encoding.UTF8.GetBytes(state.CodeHash);
        return CryptographicOperations.FixedTimeEquals(enteredHash, storedHash) ? OtpResult.Correct : OtpResult.Wrong;
    }

    // How long the shopper must wait before asking for another code. Zero means now.
    public static int SecondsUntilResend(DateTimeOffset? lastSentAt, DateTimeOffset now)
    {
        if (lastSentAt is null)
        {
            return 0;
        }
        var wait = lastSentAt.Value + ResendGap - now;
        return wait <= TimeSpan.Zero ? 0 : (int)Math.Ceiling(wait.TotalSeconds);
    }
}
