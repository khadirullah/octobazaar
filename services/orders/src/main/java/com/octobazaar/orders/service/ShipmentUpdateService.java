package com.octobazaar.orders.service;

import com.octobazaar.orders.domain.OrderRepository;
import com.octobazaar.orders.domain.OrderStateException;
import com.octobazaar.orders.domain.ProcessedEvent;
import com.octobazaar.orders.domain.ProcessedEventRepository;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.events.IncomingEvent;
import com.octobazaar.orders.events.OrderEventOutbox;
import com.octobazaar.orders.events.OrderEventType;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Applies parcel updates from the shipping service to orders. */
@Service
public class ShipmentUpdateService {

    private static final Logger log = LoggerFactory.getLogger(ShipmentUpdateService.class);

    private final OrderRepository orderRepository;
    private final ProcessedEventRepository processedEventRepository;
    private final SettingsService settingsService;
    private final OrderEventOutbox eventOutbox;

    public ShipmentUpdateService(OrderRepository orderRepository,
                                 ProcessedEventRepository processedEventRepository,
                                 SettingsService settingsService,
                                 OrderEventOutbox eventOutbox) {
        this.orderRepository = orderRepository;
        this.processedEventRepository = processedEventRepository;
        this.settingsService = settingsService;
        this.eventOutbox = eventOutbox;
    }

    /**
     * Runs in one transaction. The processed_events row, the order change and the
     * follow-up event in the outbox are saved together, or the whole message is retried.
     *
     * The status times use the moment shipping says the change happened, so a message
     * that waited in Kafka still records the real delivery time.
     */
    @Transactional
    public void apply(IncomingEvent event) {
        if (processedEventRepository.existsById(event.eventId())) {
            log.info("skipped shipment event {} already handled", event.eventId());
            return;
        }
        processedEventRepository.save(new ProcessedEvent(event.eventId(), event.type(), Instant.now()));

        Optional<ShopOrder> found = orderRepository.findById(event.orderId());
        if (found.isEmpty()) {
            log.warn("shipment event {} names order {}, which does not exist", event.type(), event.orderId());
            return;
        }
        ShopOrder order = found.get();
        Instant happenedAt = event.occurredAtOrNow();

        try {
            switch (event.type()) {
                case "SHIPMENT_SHIPPED" -> {
                    order.ship(event.dataText("courier"), event.dataText("trackingNumber"), happenedAt);
                    eventOutbox.record(OrderEventType.ORDER_SHIPPED, order);
                    log.info("order {} shipped with {} as {}", order.getId(), order.getCourier(),
                            order.getTrackingNumber());
                }
                case "SHIPMENT_OUT_FOR_DELIVERY" -> {
                    order.markOutForDelivery(happenedAt);
                    eventOutbox.record(OrderEventType.ORDER_OUT_FOR_DELIVERY, order);
                    log.info("order {} out for delivery", order.getId());
                }
                case "SHIPMENT_DELIVERED" -> {
                    order.deliver(happenedAt, settingsService.current().returnWindow());
                    eventOutbox.record(OrderEventType.ORDER_DELIVERED, order);
                    log.info("order {} delivered, returns open until {}", order.getId(),
                            order.getReturnWindowEndsAt());
                }
                default -> log.info("ignored shipment event type {}", event.type());
            }
        } catch (OrderStateException wrongState) {
            // For example a delivery for an order that was already delivered. Nothing to change.
            log.warn("ignored {} for order {} in status {}: {}", event.type(), order.getId(),
                    order.getStatus(), wrongState.getMessage());
        }
    }
}
