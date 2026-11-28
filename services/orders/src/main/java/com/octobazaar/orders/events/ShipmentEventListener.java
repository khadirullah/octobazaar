package com.octobazaar.orders.events;

import com.octobazaar.orders.service.ShipmentUpdateService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/** Reads parcel updates from the shipping service. */
@Component
public class ShipmentEventListener {

    private static final Logger log = LoggerFactory.getLogger(ShipmentEventListener.class);

    private final JsonMapper jsonMapper;
    private final ShipmentUpdateService shipmentUpdateService;

    public ShipmentEventListener(JsonMapper jsonMapper, ShipmentUpdateService shipmentUpdateService) {
        this.jsonMapper = jsonMapper;
        this.shipmentUpdateService = shipmentUpdateService;
    }

    @KafkaListener(topics = "shipment-events", groupId = "orders")
    public void onMessage(String message) {
        IncomingEvent event;
        try {
            event = IncomingEvent.from(jsonMapper.readTree(message));
        } catch (JacksonException | IllegalArgumentException error) {
            // A broken message will never parse, so retrying it would only block the topic.
            log.error("skipped a shipment event that could not be read: {}", error.getMessage());
            return;
        }
        shipmentUpdateService.apply(event);
    }
}
