package com.octobazaar.orders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.octobazaar.orders.domain.OrderRepository;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.domain.ProcessedEventRepository;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.domain.ShopSettings;
import com.octobazaar.orders.events.IncomingEvent;
import com.octobazaar.orders.events.OrderEventOutbox;
import com.octobazaar.orders.events.OrderEventType;
import com.octobazaar.orders.service.SettingsService;
import com.octobazaar.orders.service.ShipmentUpdateService;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** How parcel updates from the shipping service change an order. No database or Kafka needed. */
class ShipmentUpdateServiceTest {

    private static final Instant SHIPPED_AT = Instant.parse("2026-11-28T09:00:00Z");

    private final JsonMapper mapper = JsonMapper.builder().build();
    private OrderRepository orders;
    private ProcessedEventRepository processedEvents;
    private OrderEventOutbox outbox;
    private ShipmentUpdateService service;

    @BeforeEach
    void setUp() {
        orders = mock(OrderRepository.class);
        processedEvents = mock(ProcessedEventRepository.class);
        outbox = mock(OrderEventOutbox.class);

        ShopSettings settings = mock(ShopSettings.class);
        when(settings.returnWindow()).thenReturn(Duration.ofDays(10));
        SettingsService settingsService = mock(SettingsService.class);
        when(settingsService.current()).thenReturn(settings);

        service = new ShipmentUpdateService(orders, processedEvents, settingsService, outbox);
    }

    @Test
    void shippedSetsTheCourierAndTrackingNumberAndRecordsOrderShipped() {
        ShopOrder order = TestOrders.paidOrder();
        when(orders.findById(42L)).thenReturn(Optional.of(order));

        service.apply(event("e1", "SHIPMENT_SHIPPED", SHIPPED_AT,
                "{\"shipmentId\": \"17\", \"courier\": \"Octo Express\", \"trackingNumber\": \"OBX4821930576\"}"));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.SHIPPED);
        assertThat(order.getCourier()).isEqualTo("Octo Express");
        assertThat(order.getTrackingNumber()).isEqualTo("OBX4821930576");
        assertThat(order.getShippedAt()).isEqualTo(SHIPPED_AT);
        verify(outbox).record(OrderEventType.ORDER_SHIPPED, order);
    }

    @Test
    void deliveredUsesTheReturnWindowSettingAndTheTimeShippingReported() {
        ShopOrder order = TestOrders.shippedOrder(SHIPPED_AT);
        order.markOutForDelivery(SHIPPED_AT.plusSeconds(3_600));
        when(orders.findById(42L)).thenReturn(Optional.of(order));
        Instant deliveredAt = SHIPPED_AT.plusSeconds(7_200);

        service.apply(event("e2", "SHIPMENT_DELIVERED", deliveredAt, "{\"shipmentId\": \"17\"}"));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.DELIVERED);
        assertThat(order.getDeliveredAt()).isEqualTo(deliveredAt);
        assertThat(order.getReturnWindowEndsAt()).isEqualTo(deliveredAt.plus(Duration.ofDays(10)));
        verify(outbox).record(OrderEventType.ORDER_DELIVERED, order);
    }

    @Test
    void anEventAlreadyHandledChangesNothing() {
        when(processedEvents.existsById("e3")).thenReturn(true);

        service.apply(event("e3", "SHIPMENT_OUT_FOR_DELIVERY", SHIPPED_AT, "{}"));

        verify(orders, never()).findById(any());
        verify(outbox, never()).record(any(), any());
    }

    @Test
    void anUpdateOutOfOrderIsIgnoredWithoutAnEvent() {
        ShopOrder order = TestOrders.paidOrder();
        when(orders.findById(42L)).thenReturn(Optional.of(order));

        service.apply(event("e4", "SHIPMENT_DELIVERED", SHIPPED_AT, "{}"));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAID);
        verify(outbox, never()).record(any(), any());
    }

    private IncomingEvent event(String eventId, String type, Instant occurredAt, String dataJson) {
        String json = "{\"eventId\": \"" + eventId + "\", \"type\": \"" + type + "\", \"occurredAt\": \""
                + occurredAt + "\", \"orderId\": 42, \"data\": " + dataJson + "}";
        return IncomingEvent.from(mapper.readTree(json));
    }
}
