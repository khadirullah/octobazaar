using Prometheus;

namespace Octobazaar.Payments;

public static class PaymentMetrics
{
    public static readonly Counter CardTokens = Metrics.CreateCounter(
        "payments_card_tokens_total", "Card tokens made at checkout, by status", "status");

    public static readonly Counter Charges = Metrics.CreateCounter(
        "payments_charges_total", "Charges for orders, by result", "result");

    public static readonly Counter Refunds = Metrics.CreateCounter(
        "payments_refunds_total", "Refunds recorded");

    public static readonly Counter EventsHandled = Metrics.CreateCounter(
        "payments_kafka_events_total", "Events read from order-events, by type and result", "type", "result");

    public static readonly Counter OtpEmails = Metrics.CreateCounter(
        "payments_otp_emails_total", "Card OTP emails asked of the notifications service, by result", "result");
}
