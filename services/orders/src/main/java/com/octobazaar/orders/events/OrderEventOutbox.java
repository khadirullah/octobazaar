package com.octobazaar.orders.events;

import com.octobazaar.orders.domain.ShopOrder;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * Records an order event in the outbox table. OutboxRelay sends it to Kafka a moment later.
 *
 * It must run inside the transaction that changes the order. That way the change and its
 * events are saved together or not at all, and Kafka being down never blocks a customer.
 */
@Component
public class OrderEventOutbox {

    public static final String TOPIC = "order-events";

    private final OutboxStore store;
    private final JsonMapper jsonMapper;

    public OrderEventOutbox(OutboxStore store, JsonMapper jsonMapper) {
        this.store = store;
        this.jsonMapper = jsonMapper;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void record(OrderEventType type, ShopOrder order) {
        UUID eventId = UUID.randomUUID();
        Instant now = Instant.now();
        String json = OrderEvents.toJson(jsonMapper, type, order, eventId, now);
        // The order id is the key, so every event for one order lands on the same partition, in order.
        store.add(eventId.toString(), TOPIC, String.valueOf(order.getId()), type.name(), json, now);
    }
}
