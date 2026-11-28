package com.octobazaar.orders.events;

/** One event waiting in the outbox_events table. */
public record OutboxEvent(long id, String eventId, String topic, String messageKey, String eventType, String payload) {
}
