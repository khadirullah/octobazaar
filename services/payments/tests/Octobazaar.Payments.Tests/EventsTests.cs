using System.Text.Json;
using Octobazaar.Payments.Kafka;

namespace Octobazaar.Payments.Tests;

public class EventsTests
{
    private const string OrderCreated = """
        {
          "eventId": "6f1c0c8e-3b0a-4a39-9b55-6d2f0f6a0c11",
          "type": "ORDER_CREATED",
          "occurredAt": "2026-11-28T10:15:00Z",
          "orderId": 42,
          "data": { "userId": "7", "paymentToken": "tok_abc", "totalPaise": 2499900 }
        }
        """;

    [Fact]
    public void An_order_event_is_read_with_its_fields()
    {
        var orderEvent = OrderEvent.TryParse(OrderCreated)!;

        Assert.Equal("ORDER_CREATED", orderEvent.Type);
        Assert.Equal("42", orderEvent.OrderIdText);
        Assert.Equal("7", orderEvent.DataString("userId"));
        Assert.Equal("tok_abc", orderEvent.DataString("paymentToken"));
        Assert.Equal(2499900, orderEvent.DataLong("totalPaise"));
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("""{"type":"ORDER_CREATED","orderId":1,"data":{}}""")]
    [InlineData("""{"eventId":"x","type":"ORDER_CREATED","data":{}}""")]
    [InlineData("""{"eventId":"x","type":"ORDER_CREATED","orderId":1}""")]
    public void A_message_without_the_envelope_fields_is_refused(string json)
    {
        Assert.Null(OrderEvent.TryParse(json));
    }

    [Fact]
    public void A_reply_keeps_the_order_id_in_its_original_form()
    {
        var cause = OrderEvent.TryParse(OrderCreated)!;
        var reply = PaymentEvent.ReplyTo(cause, EventTypes.PaymentFailed, new { reason = "Card declined" });

        using var json = JsonDocument.Parse(reply.ToJson());
        Assert.Equal("PAYMENT_FAILED", json.RootElement.GetProperty("type").GetString());
        Assert.Equal(42, json.RootElement.GetProperty("orderId").GetInt32());
        Assert.Equal("Card declined", json.RootElement.GetProperty("data").GetProperty("reason").GetString());
    }

    [Fact]
    public void Replying_twice_to_the_same_event_gives_the_same_event_id()
    {
        var cause = OrderEvent.TryParse(OrderCreated)!;

        var first = PaymentEvent.ReplyTo(cause, EventTypes.PaymentSucceeded, new { });
        var second = PaymentEvent.ReplyTo(cause, EventTypes.PaymentSucceeded, new { });
        var otherType = PaymentEvent.ReplyTo(cause, EventTypes.PaymentFailed, new { });

        Assert.Equal(first.EventId, second.EventId);
        Assert.NotEqual(first.EventId, otherType.EventId);
        Assert.True(Guid.TryParse(first.EventId, out _));
    }
}
