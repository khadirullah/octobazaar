package com.octobazaar.orders.events;

import com.octobazaar.orders.domain.OrderItem;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.domain.ShippingAddress;
import com.octobazaar.orders.domain.ShopOrder;
import java.time.Instant;
import java.util.UUID;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Builds the JSON for one order event. The shape is plain JSON so catalog (Node),
 * payments (.NET) and notifications (Python) can all read it.
 */
public final class OrderEvents {

    private OrderEvents() {
    }

    public static String toJson(JsonMapper mapper, OrderEventType type, ShopOrder order,
                                UUID eventId, Instant occurredAt) {
        ObjectNode envelope = mapper.createObjectNode();
        envelope.put("eventId", eventId.toString());
        envelope.put("type", type.name());
        envelope.put("occurredAt", occurredAt.toString());
        envelope.put("orderId", order.getId());
        envelope.set("data", snapshot(mapper, type, order));
        return mapper.writeValueAsString(envelope);
    }

    /** The order as it is at the moment of the event. */
    private static ObjectNode snapshot(JsonMapper mapper, OrderEventType type, ShopOrder order) {
        ObjectNode data = mapper.createObjectNode();
        data.put("orderId", order.getId());
        data.put("userId", order.getUserId());
        data.put("customerEmail", order.getCustomerEmail());
        data.put("customerName", order.getCustomerName());
        data.put("status", order.getStatus().name());
        data.put("totalPaise", order.getTotalPaise());
        data.put("paymentToken", order.getPaymentToken());
        data.put("reason", reasonFor(type, order));

        ArrayNode items = data.putArray("items");
        for (OrderItem item : order.getItems()) {
            ObjectNode line = items.addObject();
            line.put("productId", item.getProductId());
            line.put("name", item.getProductName());
            line.put("quantity", item.getQuantity());
            line.put("unitPricePaise", item.getUnitPricePaise());
        }

        // Shipping builds the parcel label from this address when the order is paid.
        ShippingAddress address = order.getShippingAddress();
        ObjectNode shippingAddress = data.putObject("shippingAddress");
        shippingAddress.put("fullName", address.getFullName());
        shippingAddress.put("phone", address.getPhone());
        shippingAddress.put("line1", address.getLine1());
        shippingAddress.put("line2", address.getLine2());
        shippingAddress.put("city", address.getCity());
        shippingAddress.put("state", address.getState());
        shippingAddress.put("pincode", address.getPincode());

        // These stay null until shipping reports them.
        data.put("courier", order.getCourier());
        data.put("trackingNumber", order.getTrackingNumber());
        Instant returnWindowEndsAt = order.getReturnWindowEndsAt();
        data.put("returnWindowEndsAt", returnWindowEndsAt == null ? null : returnWindowEndsAt.toString());
        return data;
    }

    /** The reason that belongs to this event, or null when the event has none. */
    static String reasonFor(OrderEventType type, ShopOrder order) {
        return switch (type) {
            case ORDER_CANCELLED -> order.getStatus() == OrderStatus.PAYMENT_FAILED
                    ? order.getFailureReason()
                    : order.getCancelReason();
            case REFUND_REQUESTED -> order.getStatus() == OrderStatus.RETURNED
                    ? order.getReturnReason()
                    : order.getCancelReason();
            case RETURN_REQUESTED, RETURN_APPROVED -> order.getReturnReason();
            case RETURN_REJECTED -> order.getReturnRejectionReason();
            default -> null;
        };
    }
}
