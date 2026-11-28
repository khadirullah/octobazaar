package com.octobazaar.orders.service;

import com.octobazaar.orders.api.ApiException;
import com.octobazaar.orders.auth.CurrentUser;
import com.octobazaar.orders.domain.OrderRepository;
import com.octobazaar.orders.domain.OrderStatus;
import com.octobazaar.orders.domain.RefundStatus;
import com.octobazaar.orders.domain.ShopOrder;
import com.octobazaar.orders.events.OrderEventOutbox;
import com.octobazaar.orders.events.OrderEventType;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reads orders and applies customer and admin actions.
 *
 * Every action saves the change and records its events in the outbox inside one
 * transaction. OutboxRelay sends them to Kafka afterwards. So the database never says
 * "cancelled" without a matching event, and Kafka being down never blocks a customer.
 *
 * Shipped, out for delivery and delivered are not actions here. The shipping service
 * owns them, and ShipmentUpdateService applies what it reports.
 */
@Service
public class OrderService {

    private static final Logger log = LoggerFactory.getLogger(OrderService.class);
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");
    private static final int MAX_PAGE_SIZE = 50;
    private static final int MIN_EXTENSION_DAYS = 1;
    private static final int MAX_EXTENSION_DAYS = 30;

    private final OrderRepository orderRepository;
    private final OrderEventOutbox eventOutbox;

    public OrderService(OrderRepository orderRepository, OrderEventOutbox eventOutbox) {
        this.orderRepository = orderRepository;
        this.eventOutbox = eventOutbox;
    }

    // ---------- Customer ----------

    @Transactional(readOnly = true)
    public OrderView getOwnOrder(CurrentUser user, long orderId) {
        return OrderView.of(findOwn(user, orderId), Instant.now());
    }

    @Transactional(readOnly = true)
    public PageView<OrderView> listOwnOrders(CurrentUser user, int page, int pageSize) {
        Page<ShopOrder> orders = orderRepository.findByUserId(user.id(), newestFirst(page, pageSize));
        return toPageView(orders);
    }

    @Transactional
    public OrderView cancelOwnOrder(CurrentUser user, long orderId, String reason) {
        ShopOrder order = findOwn(user, orderId);
        cancel(order, reasonOrDefault(reason, "Cancelled by customer"));
        return OrderView.of(order, Instant.now());
    }

    @Transactional
    public OrderView requestReturn(CurrentUser user, long orderId, String reason) {
        if (reason == null || reason.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Tell us why you are returning this order");
        }
        ShopOrder order = findOwn(user, orderId);
        order.requestReturn(reason.trim(), Instant.now());
        eventOutbox.record(OrderEventType.RETURN_REQUESTED, order);
        // Write the new request now, so the answer carries its id.
        orderRepository.flush();
        log.info("return request number {} for order {}", order.getReturnRequests().size(), orderId);
        return OrderView.of(order, Instant.now());
    }

    // ---------- Admin ----------

    @Transactional(readOnly = true)
    public PageView<OrderView> listAllOrders(OrderStatus status, int page, int pageSize) {
        Pageable pageable = newestFirst(page, pageSize);
        Page<ShopOrder> orders = status == null
                ? orderRepository.findAll(pageable)
                : orderRepository.findByStatus(status, pageable);
        return toPageView(orders);
    }

    @Transactional(readOnly = true)
    public OrderView getAnyOrder(long orderId) {
        return OrderView.of(findAny(orderId), Instant.now());
    }

    @Transactional
    public OrderView cancelAsAdmin(long orderId, String reason) {
        ShopOrder order = findAny(orderId);
        cancel(order, reasonOrDefault(reason, "Cancelled by the shop"));
        return OrderView.of(order, Instant.now());
    }

    @Transactional
    public OrderView approveReturn(long orderId) {
        ShopOrder order = findAny(orderId);
        order.approveReturn(Instant.now());
        eventOutbox.record(OrderEventType.RETURN_APPROVED, order);
        eventOutbox.record(OrderEventType.REFUND_REQUESTED, order);
        return OrderView.of(order, Instant.now());
    }

    @Transactional
    public OrderView rejectReturn(long orderId, String reason) {
        if (reason == null || reason.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Give a reason for rejecting the return");
        }
        ShopOrder order = findAny(orderId);
        order.rejectReturn(reason.trim(), Instant.now());
        eventOutbox.record(OrderEventType.RETURN_REJECTED, order);
        return OrderView.of(order, Instant.now());
    }

    /** Gives one delivered order more days to return, for example after a delayed pickup. */
    @Transactional
    public OrderView extendReturnWindow(long orderId, Integer days) {
        if (days == null || days < MIN_EXTENSION_DAYS || days > MAX_EXTENSION_DAYS) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "days must be between " + MIN_EXTENSION_DAYS + " and " + MAX_EXTENSION_DAYS);
        }
        ShopOrder order = findAny(orderId);
        order.extendReturnWindow(days, Instant.now());
        eventOutbox.record(OrderEventType.RETURN_WINDOW_EXTENDED, order);
        log.info("order {} return window extended by {} days to {}", orderId, days, order.getReturnWindowEndsAt());
        return OrderView.of(order, Instant.now());
    }

    /**
     * Staff test tool. Sets one delivered order's last day to return to an exact time, so a
     * tester can see a window close without waiting days. The caller checks that the tool is on.
     */
    @Transactional
    public OrderView setReturnDeadline(long orderId, String rawDeadline) {
        Instant now = Instant.now();
        Instant deadline = ReturnDeadlines.parse(rawDeadline, now);
        ShopOrder order = findAny(orderId);
        order.setReturnDeadline(deadline, now);
        eventOutbox.record(OrderEventType.RETURN_WINDOW_CHANGED, order);
        log.info("order {} return deadline set by hand to {}", orderId, deadline);
        return OrderView.of(order, now);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> stats() {
        Instant startOfToday = LocalDate.now(INDIA).atStartOfDay(INDIA).toInstant();

        Map<String, Long> byStatus = new LinkedHashMap<>();
        for (OrderStatus status : OrderStatus.values()) {
            byStatus.put(status.name(), 0L);
        }
        for (OrderRepository.StatusCount row : orderRepository.countGroupedByStatus()) {
            byStatus.put(row.getStatus().name(), row.getCount());
        }

        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("ordersToday", orderRepository.countByCreatedAtGreaterThanEqual(startOfToday));
        stats.put("revenueTodayPaise", orderRepository.sumTotalPaidSince(startOfToday, RefundStatus.NONE));
        stats.put("ordersByStatus", byStatus);
        stats.put("pendingReturns", orderRepository.countByStatus(OrderStatus.RETURN_REQUESTED));
        return stats;
    }

    // ---------- Used by checkout ----------

    /**
     * Saves a new order and its ORDER_CREATED event together. Payments charges the card
     * once the relay has sent the event.
     */
    @Transactional
    public ShopOrder placeOrder(ShopOrder order) {
        ShopOrder saved = orderRepository.save(order);
        eventOutbox.record(OrderEventType.ORDER_CREATED, saved);
        return saved;
    }

    // ---------- Helpers ----------

    /** Cancelling a paid order also asks payments for a refund. */
    private void cancel(ShopOrder order, String reason) {
        order.cancel(reason, Instant.now());
        eventOutbox.record(OrderEventType.ORDER_CANCELLED, order);
        eventOutbox.record(OrderEventType.REFUND_REQUESTED, order);
        log.info("order {} cancelled: {}", order.getId(), reason);
    }

    private ShopOrder findOwn(CurrentUser user, long orderId) {
        return orderRepository.findByIdAndUserId(orderId, user.id())
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Order not found"));
    }

    private ShopOrder findAny(long orderId) {
        return orderRepository.findById(orderId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "Order not found"));
    }

    private static Pageable newestFirst(int page, int pageSize) {
        int safePage = Math.max(page, 1);
        int safeSize = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE);
        return PageRequest.of(safePage - 1, safeSize,
                Sort.by(Sort.Direction.DESC, "createdAt").and(Sort.by(Sort.Direction.DESC, "id")));
    }

    private static PageView<OrderView> toPageView(Page<ShopOrder> orders) {
        Instant now = Instant.now();
        return new PageView<>(
                orders.getContent().stream().map(order -> OrderView.of(order, now)).toList(),
                orders.getNumber() + 1,
                orders.getSize(),
                orders.getTotalElements(),
                orders.getTotalPages());
    }

    private static String reasonOrDefault(String reason, String fallback) {
        return reason == null || reason.isBlank() ? fallback : reason.trim();
    }
}
