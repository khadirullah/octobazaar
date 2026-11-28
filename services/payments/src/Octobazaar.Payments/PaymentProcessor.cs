using System.Security.Cryptography;
using Npgsql;
using Octobazaar.Payments.Cards;
using Octobazaar.Payments.Data;
using Octobazaar.Payments.Kafka;

namespace Octobazaar.Payments;

// Charges cards and records refunds when orders asks for it through Kafka.
//
// Each event runs in one database transaction. The reply goes to Kafka before
// the transaction commits, so a crash in between means the event is handled
// again rather than lost. The repeat reply carries the same eventId, so orders skips it.
public sealed class PaymentProcessor(NpgsqlDataSource dataSource, PaymentEventsProducer producer, ILogger<PaymentProcessor> logger)
{
    public const string InvalidTokenReason = "Payment token is not valid";
    public const string OtpNotDoneReason = "Card OTP was not completed";

    // Returns a short word for the metrics label.
    public async Task<string> HandleAsync(OrderEvent orderEvent, CancellationToken cancellationToken)
    {
        if (orderEvent.Type is not (EventTypes.OrderCreated or EventTypes.RefundRequested))
        {
            return "ignored";
        }

        await using var connection = await dataSource.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await MarkProcessedAsync(connection, transaction, orderEvent, cancellationToken))
        {
            logger.LogInformation("Skipped event {EventId}, already handled", orderEvent.EventId);
            return "duplicate";
        }

        var (reply, result) = orderEvent.Type == EventTypes.OrderCreated
            ? await ChargeAsync(connection, transaction, orderEvent, cancellationToken)
            : await RefundAsync(connection, transaction, orderEvent, cancellationToken);

        if (reply is not null)
        {
            await producer.PublishAsync(reply, cancellationToken);
        }
        await transaction.CommitAsync(cancellationToken);
        return result;
    }

    private async Task<(PaymentEvent?, string)> ChargeAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, OrderEvent orderEvent, CancellationToken cancellationToken)
    {
        var orderId = orderEvent.OrderIdText;
        var userId = orderEvent.DataString("userId");
        var tokenText = orderEvent.DataString("paymentToken");
        var amount = orderEvent.DataLong("totalPaise");

        if (amount is null || amount <= 0 || userId is null)
        {
            logger.LogError("Order {OrderId} event has no userId or totalPaise, nothing charged", orderId);
            return (PaymentEvent.ReplyTo(orderEvent, EventTypes.PaymentFailed, new { reason = InvalidTokenReason }), "bad_event");
        }

        if (await PaymentExistsAsync(connection, transaction, orderId, cancellationToken))
        {
            logger.LogWarning("Order {OrderId} already has a payment, not charging again", orderId);
            return (null, "already_paid");
        }

        var token = tokenText is null ? null : await CardTokenStore.FindForUpdateAsync(connection, transaction, tokenText, cancellationToken);
        var now = DateTimeOffset.UtcNow;

        string? failureReason;
        if (token is null || token.UserId != userId || token.Status == TokenStatus.Used || token.IsExpired(now))
        {
            failureReason = InvalidTokenReason;
        }
        else if (token.Status == TokenStatus.OtpRequired)
        {
            failureReason = OtpNotDoneReason;
        }
        else
        {
            await CardTokenStore.MarkUsedAsync(connection, transaction, token.Token, cancellationToken);
            failureReason = TestCards.FailureReason(token.Behaviour);
        }

        var paymentId = NewId("pay_");
        await using (var insert = new NpgsqlCommand("""
            INSERT INTO payments (id, order_id, user_id, token, amount_paise, status, failure_reason, card_brand, card_last4)
            VALUES (@id, @orderId, @userId, @token, @amount, @status, @reason, @brand, @last4)
            """, connection, transaction))
        {
            insert.Parameters.AddWithValue("id", paymentId);
            insert.Parameters.AddWithValue("orderId", orderId);
            insert.Parameters.AddWithValue("userId", userId);
            insert.Parameters.AddWithValue("token", tokenText ?? "");
            insert.Parameters.AddWithValue("amount", amount.Value);
            insert.Parameters.AddWithValue("status", failureReason is null ? "SUCCEEDED" : "FAILED");
            insert.Parameters.AddWithValue("reason", (object?)failureReason ?? DBNull.Value);
            insert.Parameters.AddWithValue("brand", (object?)token?.CardBrand ?? DBNull.Value);
            insert.Parameters.AddWithValue("last4", (object?)token?.CardLast4 ?? DBNull.Value);
            await insert.ExecuteNonQueryAsync(cancellationToken);
        }

        if (failureReason is not null)
        {
            PaymentMetrics.Charges.WithLabels("failed").Inc();
            logger.LogInformation("Payment for order {OrderId} failed: {Reason}", orderId, failureReason);
            return (PaymentEvent.ReplyTo(orderEvent, EventTypes.PaymentFailed, new { reason = failureReason }), "payment_failed");
        }

        PaymentMetrics.Charges.WithLabels("succeeded").Inc();
        logger.LogInformation("Payment {PaymentId} for order {OrderId} succeeded, {Amount} paise on {Brand} ending {Last4}",
            paymentId, orderId, amount.Value, token!.CardBrand, token.CardLast4);
        return (PaymentEvent.ReplyTo(orderEvent, EventTypes.PaymentSucceeded, new
        {
            paymentId,
            amountPaise = amount.Value,
            cardBrand = token.CardBrand,
            cardLast4 = token.CardLast4,
        }), "payment_succeeded");
    }

    private async Task<(PaymentEvent?, string)> RefundAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, OrderEvent orderEvent, CancellationToken cancellationToken)
    {
        var orderId = orderEvent.OrderIdText;
        var amount = orderEvent.DataLong("totalPaise");

        string? paymentId = null;
        long paidAmount = 0;
        await using (var find = new NpgsqlCommand(
            "SELECT id, amount_paise FROM payments WHERE order_id = @orderId AND status = 'SUCCEEDED'", connection, transaction))
        {
            find.Parameters.AddWithValue("orderId", orderId);
            await using var reader = await find.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                paymentId = reader.GetString(0);
                paidAmount = reader.GetInt64(1);
            }
        }

        if (paymentId is null)
        {
            logger.LogWarning("Order {OrderId} has no successful payment, nothing to refund", orderId);
            return (null, "no_payment");
        }

        // Never refund more than was paid.
        var refundAmount = Math.Min(amount ?? paidAmount, paidAmount);
        var refundId = NewId("rf_");

        await using var insert = new NpgsqlCommand("""
            INSERT INTO refunds (id, order_id, payment_id, amount_paise)
            VALUES (@id, @orderId, @paymentId, @amount)
            ON CONFLICT (order_id) DO NOTHING
            """, connection, transaction);
        insert.Parameters.AddWithValue("id", refundId);
        insert.Parameters.AddWithValue("orderId", orderId);
        insert.Parameters.AddWithValue("paymentId", paymentId);
        insert.Parameters.AddWithValue("amount", refundAmount);

        if (await insert.ExecuteNonQueryAsync(cancellationToken) == 0)
        {
            logger.LogWarning("Order {OrderId} is already refunded", orderId);
            return (null, "already_refunded");
        }

        PaymentMetrics.Refunds.Inc();
        logger.LogInformation("Refund {RefundId} of {Amount} paise recorded for order {OrderId}", refundId, refundAmount, orderId);
        return (PaymentEvent.ReplyTo(orderEvent, EventTypes.RefundSucceeded, new { refundId, amountPaise = refundAmount }), "refund_succeeded");
    }

    // Returns false when this eventId was handled before.
    private static async Task<bool> MarkProcessedAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, OrderEvent orderEvent, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand("""
            INSERT INTO processed_events (event_id, event_type) VALUES (@eventId, @type)
            ON CONFLICT (event_id) DO NOTHING
            """, connection, transaction);
        command.Parameters.AddWithValue("eventId", orderEvent.EventId);
        command.Parameters.AddWithValue("type", orderEvent.Type);
        return await command.ExecuteNonQueryAsync(cancellationToken) == 1;
    }

    private static async Task<bool> PaymentExistsAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, string orderId, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand("SELECT 1 FROM payments WHERE order_id = @orderId", connection, transaction);
        command.Parameters.AddWithValue("orderId", orderId);
        return await command.ExecuteScalarAsync(cancellationToken) is not null;
    }

    public static string NewId(string prefix) => prefix + Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant();
}
