package com.octobazaar.orders;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.octobazaar.orders.clients.CartClient;
import com.octobazaar.orders.clients.CartClient.ReturnedItem;
import com.octobazaar.orders.domain.OrderRepository;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.domain.ProcessedEventRepository;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.events.IncomingEvent;
import com.octobazaar.orders.events.OrderEventOutbox;
import com.octobazaar.orders.events.OrderEventType;
import com.octobazaar.orders.service.PaymentResultService;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/** How payment results change an order and the shopper's cart. No database, Kafka or cart service needed. */
class PaymentResultServiceTest {

    private final JsonMapper mapper = JsonMapper.builder().build();
    private OrderRepository orders;
    private ProcessedEventRepository processedEvents;
    private OrderEventOutbox outbox;
    private CartClient cart;
    private PaymentResultService service;

    @BeforeEach
    void setUp() {
        orders = mock(OrderRepository.class);
        processedEvents = mock(ProcessedEventRepository.class);
        outbox = mock(OrderEventOutbox.class);
        cart = mock(CartClient.class);
        service = new PaymentResultService(orders, processedEvents, outbox, cart);
        // Stands in for the transaction Spring opens around apply.
        TransactionSynchronizationManager.initSynchronization();
    }

    @AfterEach
    void tearDown() {
        TransactionSynchronizationManager.clearSynchronization();
    }

    @Test
    void aDeclinedCardPutsTheItemsBackInTheCartOnceTheChangeIsSaved() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900, 99_900);
        when(orders.findById(42L)).thenReturn(Optional.of(order));

        service.apply(event("e1", "PAYMENT_FAILED", "{\"reason\": \"Card declined\"}"));

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAYMENT_FAILED);
        verify(outbox).record(OrderEventType.ORDER_CANCELLED, order);
        // Nothing goes to the cart until the transaction is saved.
        verify(cart, never()).putItemsBack(anyString(), anyList());

        commit();

        verify(cart).putItemsBack("7", List.of(new ReturnedItem("MOB-1000", 1), new ReturnedItem("MOB-1001", 1)));
    }

    @Test
    void aPaidOrderLeavesTheCartAlone() {
        ShopOrder order = TestOrders.pendingOrder(2_499_900);
        when(orders.findById(42L)).thenReturn(Optional.of(order));

        service.apply(event("e2", "PAYMENT_SUCCEEDED",
                "{\"paymentId\": \"pay_1\", \"cardBrand\": \"Visa\", \"cardLast4\": \"4242\"}"));
        commit();

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAID);
        verify(cart, never()).putItemsBack(anyString(), anyList());
    }

    @Test
    void aFailureForAnOrderThatIsAlreadyPaidChangesNothing() {
        ShopOrder order = TestOrders.paidOrder();
        when(orders.findById(42L)).thenReturn(Optional.of(order));

        service.apply(event("e3", "PAYMENT_FAILED", "{\"reason\": \"Card declined\"}"));
        commit();

        assertThat(order.getStatus()).isEqualTo(OrderStatus.PAID);
        verify(cart, never()).putItemsBack(anyString(), anyList());
        verify(outbox, never()).record(any(), any());
    }

    @Test
    void anEventSeenBeforeIsSkipped() {
        when(processedEvents.existsById("e4")).thenReturn(true);

        service.apply(event("e4", "PAYMENT_FAILED", "{\"reason\": \"Card declined\"}"));
        commit();

        verify(cart, never()).putItemsBack(anyString(), anyList());
    }

    private void commit() {
        TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
    }

    private IncomingEvent event(String eventId, String type, String dataJson) {
        String json = "{\"eventId\": \"" + eventId + "\", \"type\": \"" + type
                + "\", \"occurredAt\": \"2026-11-28T10:00:05Z\", \"orderId\": 42, \"data\": " + dataJson + "}";
        return IncomingEvent.from(mapper.readTree(json));
    }
}
