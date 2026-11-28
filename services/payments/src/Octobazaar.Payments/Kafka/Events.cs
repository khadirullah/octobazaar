using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Octobazaar.Payments.Kafka;

public static class Topics
{
    public const string OrderEvents = "order-events";
    public const string PaymentEvents = "payment-events";
}

public static class EventTypes
{
    public const string OrderCreated = "ORDER_CREATED";
    public const string RefundRequested = "REFUND_REQUESTED";
    public const string PaymentSucceeded = "PAYMENT_SUCCEEDED";
    public const string PaymentFailed = "PAYMENT_FAILED";
    public const string RefundSucceeded = "REFUND_SUCCEEDED";
}

// One message read from order-events. The outer shape is described in docs/events.md.
// OrderId keeps its original JSON form, number or string, so it goes back out unchanged.
public sealed record OrderEvent(string EventId, string Type, JsonElement OrderId, JsonElement Data)
{
    public string OrderIdText => JsonText.AsString(OrderId);

    public string? DataString(string name) =>
        Data.TryGetProperty(name, out var value) ? JsonText.AsStringOrNull(value) : null;

    public long? DataLong(string name) =>
        Data.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number)
            ? number
            : null;

    // Returns null when the message is not JSON or misses a field every event must have.
    public static OrderEvent? TryParse(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("eventId", out var eventId) || eventId.ValueKind != JsonValueKind.String
                || !root.TryGetProperty("type", out var type) || type.ValueKind != JsonValueKind.String
                || !root.TryGetProperty("orderId", out var orderId) || orderId.ValueKind is not (JsonValueKind.String or JsonValueKind.Number)
                || !root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
            {
                return null;
            }
            return new OrderEvent(eventId.GetString()!, type.GetString()!, orderId.Clone(), data.Clone());
        }
        catch (JsonException)
        {
            return null;
        }
    }
}

// One message written to payment-events.
public sealed record PaymentEvent(string EventId, string Type, JsonElement OrderId, object Data)
{
    // The new event's id comes from the event that caused it. If the same order event
    // is handled twice, both copies of the reply carry the same id, and orders skips the second.
    public static PaymentEvent ReplyTo(OrderEvent cause, string type, object data) =>
        new(StableId($"{cause.EventId}:{type}"), type, cause.OrderId, data);

    public string ToJson() => JsonSerializer.Serialize(new
    {
        eventId = EventId,
        type = Type,
        occurredAt = DateTimeOffset.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ"),
        orderId = OrderId,
        data = Data,
    }, JsonOptions);

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private static string StableId(string text)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(text))[..16];
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x80); // version 8, a name-based UUID
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80); // RFC 9562 variant
        return new Guid(bytes, bigEndian: true).ToString();
    }
}

public static class JsonText
{
    public static string AsString(JsonElement value) =>
        AsStringOrNull(value) ?? throw new InvalidOperationException("Expected a string or a number");

    public static string? AsStringOrNull(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.String => value.GetString(),
        JsonValueKind.Number => value.GetRawText(),
        _ => null,
    };
}
