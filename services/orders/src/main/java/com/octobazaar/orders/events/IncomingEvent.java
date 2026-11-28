package com.octobazaar.orders.events;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import tools.jackson.databind.JsonNode;

/**
 * One message read from payment-events or shipment-events, with the fields orders needs.
 * Both topics use the envelope in docs/events.md.
 */
public record IncomingEvent(String eventId, String type, long orderId, Instant occurredAt, JsonNode data) {

    /** Throws IllegalArgumentException when a required field is missing. */
    public static IncomingEvent from(JsonNode root) {
        String eventId = text(root, "eventId");
        String type = text(root, "type");
        // Other services may send the order id as a number or as a string.
        long orderId = Long.parseLong(text(root, "orderId"));
        Instant occurredAt = parseTime(root.get("occurredAt"));
        JsonNode data = root.path("data");
        return new IncomingEvent(eventId, type, orderId, occurredAt, data);
    }

    public String dataText(String field) {
        JsonNode value = data.get(field);
        return value == null || value.isNull() ? null : value.asString();
    }

    /** When the event happened, or now when the sender left the time out. */
    public Instant occurredAtOrNow() {
        return occurredAt == null ? Instant.now() : occurredAt;
    }

    private static Instant parseTime(JsonNode value) {
        if (value == null || value.isNull()) {
            return null;
        }
        try {
            return Instant.parse(value.asString());
        } catch (DateTimeParseException unreadable) {
            return null;
        }
    }

    private static String text(JsonNode root, String field) {
        JsonNode value = root.get(field);
        if (value == null || value.isNull() || value.asString().isBlank()) {
            throw new IllegalArgumentException("missing " + field);
        }
        return value.asString();
    }
}
