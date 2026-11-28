package com.octobazaar.orders.service;

import com.octobazaar.orders.clients.CartClient;
import com.octobazaar.orders.clients.CartClient.ReturnedItem;
import com.octobazaar.orders.domain.OrderRepository;
import com.octobazaar.orders.domain.OrderStateException;
import com.octobazaar.orders.domain.ProcessedEvent;
import com.octobazaar.orders.domain.ProcessedEventRepository;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.events.OrderEventOutbox;
import com.octobazaar.orders.events.OrderEventType;
import com.octobazaar.orders.events.IncomingEvent;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Applies results from the payments service to orders. */
@Service
public class PaymentResultService {

    private static final Logger log = LoggerFactory.getLogger(PaymentResultService.class);

    private final OrderRepository orderRepository;
    private final ProcessedEventRepository processedEventRepository;
    private final OrderEventOutbox eventOutbox;
    private final CartClient cartClient;

    public PaymentResultService(OrderRepository orderRepository,
                                ProcessedEventRepository processedEventRepository,
                                OrderEventOutbox eventOutbox,
                                CartClient cartClient) {
        this.orderRepository = orderRepository;
        this.processedEventRepository = processedEventRepository;
        this.eventOutbox = eventOutbox;
        this.cartClient = cartClient;
    }

    /**
     * Runs in one transaction. The processed_events row, the order change and the
     * follow-up event in the outbox are saved together, or the whole message is retried.
     */
    @Transactional
    public void apply(IncomingEvent event) {
        if (processedEventRepository.existsById(event.eventId())) {
            log.info("skipped payment event {} already handled", event.eventId());
            return;
        }
        processedEventRepository.save(new ProcessedEvent(event.eventId(), event.type(), Instant.now()));

        Optional<ShopOrder> found = orderRepository.findById(event.orderId());
        if (found.isEmpty()) {
            log.warn("payment event {} names order {}, which does not exist", event.type(), event.orderId());
            return;
        }
        ShopOrder order = found.get();
        Instant now = Instant.now();

        try {
            switch (event.type()) {
                case "PAYMENT_SUCCEEDED" -> {
                    order.markPaid(event.dataText("paymentId"), event.dataText("cardBrand"),
                            event.dataText("cardLast4"), now);
                    eventOutbox.record(OrderEventType.ORDER_PAID, order);
                    log.info("order {} paid", order.getId());
                }
                case "PAYMENT_FAILED" -> {
                    String reason = event.dataText("reason");
                    order.markPaymentFailed(reason == null ? "Payment failed" : reason, now);
                    // Catalog gives the stock back and notifications tells the customer.
                    eventOutbox.record(OrderEventType.ORDER_CANCELLED, order);
                    putItemsBackAfterCommit(order);
                    log.info("order {} payment failed: {}", order.getId(), reason);
                }
                case "REFUND_SUCCEEDED" -> {
                    order.markRefunded(now);
                    eventOutbox.record(OrderEventType.ORDER_REFUNDED, order);
                    log.info("order {} refunded", order.getId());
                }
                default -> log.info("ignored payment event type {}", event.type());
            }
        } catch (OrderStateException wrongState) {
            // For example a second success for an order that is already paid. Nothing to change.
            log.warn("ignored {} for order {} in status {}: {}", event.type(), order.getId(),
                    order.getStatus(), wrongState.getMessage());
        }
    }

    /**
     * Checkout emptied the cart, so a declined card would leave the shopper with nothing.
     * The call waits until this transaction is saved. If the save failed, the event comes
     * again and the items would go back twice.
     */
    private void putItemsBackAfterCommit(ShopOrder order) {
        String userId = order.getUserId();
        List<ReturnedItem> items = order.getItems().stream()
                .map(item -> new ReturnedItem(item.getProductId(), item.getQuantity()))
                .toList();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                cartClient.putItemsBack(userId, items);
            }
        });
    }
}
