package com.octobazaar.orders;

import static org.assertj.core.api.Assertions.assertThat;

import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.events.OrderEventType;
import com.octobazaar.orders.events.OrderEvents;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The event shape other services read. It must match docs/events.md. */
class OrderEventsTest {

    private final JsonMapper mapper = JsonMapper.builder().build();
    private final UUID eventId = UUID.fromString("6f1c0c8e-3b0a-4a39-9b55-6d2f0f6a0c11");
    private final Instant occurredAt = Instant.parse("2026-11-28T10:15:00Z");

    @Test
    void theEnvelopeHasTheDocumentedFields() {
        ShopOrder order = TestOrders.paidOrder();

        JsonNode event = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_PAID, order, eventId, occurredAt));

        assertThat(event.get("eventId").asString()).isEqualTo("6f1c0c8e-3b0a-4a39-9b55-6d2f0f6a0c11");
        assertThat(event.get("type").asString()).isEqualTo("ORDER_PAID");
        assertThat(event.get("occurredAt").asString()).isEqualTo("2026-11-28T10:15:00Z");
        assertThat(event.get("orderId").isNumber()).isTrue();
        assertThat(event.get("orderId").asLong()).isEqualTo(42);
    }

    @Test
    void theDataIsASnapshotOfTheOrder() {
        ShopOrder order = TestOrders.paidOrder();

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_PAID, order, eventId, occurredAt))
                .get("data");

        assertThat(data.get("orderId").asLong()).isEqualTo(42);
        assertThat(data.get("userId").isString()).isTrue();
        assertThat(data.get("userId").asString()).isEqualTo("7");
        assertThat(data.get("customerEmail").asString()).isEqualTo("demo.customer@example.com");
        assertThat(data.get("customerName").asString()).isEqualTo("Demo Customer");
        assertThat(data.get("status").asString()).isEqualTo("PAID");
        assertThat(data.get("totalPaise").asLong()).isEqualTo(2_499_900);
        assertThat(data.get("paymentToken").asString()).isEqualTo("tok_test");
        assertThat(data.get("reason").isNull()).isTrue();

        JsonNode item = data.get("items").get(0);
        assertThat(item.get("productId").asString()).isEqualTo("MOB-1000");
        assertThat(item.get("name").asString()).isEqualTo("Phone 0");
        assertThat(item.get("quantity").asInt()).isEqualTo(1);
        assertThat(item.get("unitPricePaise").asLong()).isEqualTo(2_499_900);
    }

    @Test
    void aFailedPaymentCancelEventCarriesTheFailureReason() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900);
        order.markPaymentFailed("Card declined", Instant.now());

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_CANCELLED, order, eventId, occurredAt))
                .get("data");

        assertThat(data.get("status").asString()).isEqualTo("PAYMENT_FAILED");
        assertThat(data.get("reason").asString()).isEqualTo("Card declined");
    }

    @Test
    void aCustomerCancelEventCarriesTheCancelReason() {
        ShopOrder order = TestOrders.paidOrder();
        order.cancel("Changed my mind", Instant.now());

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_CANCELLED, order, eventId, occurredAt))
                .get("data");

        assertThat(data.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(data.get("reason").asString()).isEqualTo("Changed my mind");
    }

    @Test
    void aRejectedReturnCarriesTheRejectionReason() {
        Instant deliveredAt = Instant.parse("2026-11-20T12:00:00Z");
        ShopOrder order = TestOrders.deliveredOrder(deliveredAt);
        order.requestReturn("Wrong size", deliveredAt.plusSeconds(60));
        order.rejectReturn("Item was used", deliveredAt.plusSeconds(120));

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.RETURN_REJECTED, order, eventId, occurredAt))
                .get("data");

        assertThat(data.get("reason").asString()).isEqualTo("Item was used");
    }

    @Test
    void theDataCarriesTheAddressAndLeavesShippingFieldsNullUntilKnown() {
        ShopOrder order = TestOrders.paidOrder();

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_PAID, order, eventId, occurredAt))
                .get("data");

        JsonNode address = data.get("shippingAddress");
        assertThat(address.get("fullName").asString()).isEqualTo("Demo Customer");
        assertThat(address.get("line1").asString()).isEqualTo("123 Demo Street");
        assertThat(address.get("line2").asString()).isEmpty();
        assertThat(address.get("city").asString()).isEqualTo("Demo City");
        assertThat(address.get("pincode").asString()).isEqualTo("123456");
        assertThat(data.get("courier").isNull()).isTrue();
        assertThat(data.get("trackingNumber").isNull()).isTrue();
        assertThat(data.get("returnWindowEndsAt").isNull()).isTrue();
    }

    @Test
    void aDeliveredEventCarriesTheCourierTrackingNumberAndLastDayToReturn() {
        Instant deliveredAt = Instant.parse("2026-11-20T12:00:00Z");
        ShopOrder order = TestOrders.deliveredOrder(deliveredAt);

        JsonNode data = mapper.readTree(OrderEvents.toJson(mapper, OrderEventType.ORDER_DELIVERED, order, eventId, occurredAt))
                .get("data");

        assertThat(data.get("status").asString()).isEqualTo("DELIVERED");
        assertThat(data.get("courier").asString()).isEqualTo("Octo Express");
        assertThat(data.get("trackingNumber").asString()).isEqualTo("OBX4821930576");
        assertThat(data.get("returnWindowEndsAt").asString()).isEqualTo("2026-11-27T12:00:00Z");
    }
}
