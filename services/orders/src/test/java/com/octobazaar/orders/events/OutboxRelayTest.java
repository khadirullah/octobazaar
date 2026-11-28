package com.octobazaar.orders.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;

class OutboxRelayTest {

    private OutboxStore store;
    private KafkaTemplate<String, String> kafka;
    private SimpleMeterRegistry meters;
    private OutboxRelay relay;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        store = mock(OutboxStore.class);
        kafka = mock(KafkaTemplate.class);
        meters = new SimpleMeterRegistry();
        relay = new OutboxRelay(store, kafka, meters);
        when(store.tryLockRelay()).thenReturn(true);
    }

    @Test
    void sendsEveryPendingEventInIdOrderAndMarksEachSent() {
        when(store.findUnsent(anyInt())).thenReturn(List.of(event(1, "ORDER_CREATED"), event(2, "ORDER_PAID")));
        when(kafka.send(anyString(), anyString(), anyString())).thenReturn(accepted());

        int sent = relay.sendPending();

        assertThat(sent).isEqualTo(2);
        InOrder order = inOrder(kafka, store);
        order.verify(kafka).send("order-events", "42", "payload-1");
        order.verify(store).markSent(eq(1L), any());
        order.verify(kafka).send("order-events", "42", "payload-2");
        order.verify(store).markSent(eq(2L), any());
        assertThat(meters.get("orders_outbox_sent_events").tag("type", "ORDER_PAID").counter().count()).isEqualTo(1);
    }

    @Test
    void stopsAtTheFirstRefusedEventSoNothingLeavesOutOfOrder() {
        when(store.findUnsent(anyInt())).thenReturn(List.of(
                event(1, "ORDER_CANCELLED"), event(2, "REFUND_REQUESTED"), event(3, "ORDER_SHIPPED")));
        when(kafka.send("order-events", "42", "payload-1")).thenReturn(accepted());
        when(kafka.send("order-events", "42", "payload-2")).thenReturn(refused());

        int sent = relay.sendPending();

        assertThat(sent).isEqualTo(1);
        verify(store).markSent(eq(1L), any());
        verify(store, never()).markSent(eq(2L), any());
        verify(kafka, never()).send("order-events", "42", "payload-3");
    }

    @Test
    void doesNothingWhenAnotherInstanceHoldsTheLock() {
        when(store.tryLockRelay()).thenReturn(false);

        int sent = relay.sendPending();

        assertThat(sent).isZero();
        verify(store, never()).findUnsent(anyInt());
        verify(kafka, never()).send(anyString(), anyString(), anyString());
        verify(store, never()).markSent(anyLong(), any());
    }

    @Test
    void thePendingGaugeReadsTheUnsentCount() {
        when(store.countUnsent()).thenReturn(5L);

        assertThat(meters.get("orders_outbox_pending_events").gauge().value()).isEqualTo(5);
    }

    private static OutboxEvent event(long id, String type) {
        return new OutboxEvent(id, "event-" + id, "order-events", "42", type, "payload-" + id);
    }

    private static CompletableFuture<SendResult<String, String>> accepted() {
        return CompletableFuture.completedFuture(null);
    }

    private static CompletableFuture<SendResult<String, String>> refused() {
        return CompletableFuture.failedFuture(new IllegalStateException("broker not available"));
    }
}
