package com.octobazaar.orders.domain;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Embedded;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.temporal.ChronoField;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * One customer order and every rule about how its status may change.
 *
 * <pre>
 * PENDING_PAYMENT -> PAID -> SHIPPED -> OUT_FOR_DELIVERY -> DELIVERED -> RETURN_REQUESTED -> RETURNED
 *        |            |                                                        |
 *  PAYMENT_FAILED  CANCELLED                                         DELIVERED (return rejected)
 * </pre>
 *
 * A rejected return goes back to DELIVERED, and the customer may ask again until the
 * return window closes. Every request is kept in returnRequests.
 *
 * The shipping service drives shipped, out for delivery and delivered through Kafka.
 *
 * The class is named ShopOrder because ORDER is a reserved word in SQL and JPQL.
 */
@Entity
@Table(name = "orders")
public class ShopOrder {

    /**
     * Return deadlines are shown to customers in India time with the time of day, such as
     * 5 December 2026, 6:30 pm. The window closes at the time the parcel was delivered, so
     * the date alone does not say when it ends. The emails and the shop write it the same way.
     */
    private static final DateTimeFormatter INDIA_DEADLINE = new DateTimeFormatterBuilder()
            .appendPattern("d MMMM yyyy, h:mm ")
            .appendText(ChronoField.AMPM_OF_DAY, Map.of(0L, "am", 1L, "pm"))
            .toFormatter(Locale.ENGLISH)
            .withZone(ZoneId.of("Asia/Kolkata"));

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id")
    private String userId;

    @Column(name = "customer_email")
    private String customerEmail;

    @Column(name = "customer_name")
    private String customerName;

    @Enumerated(EnumType.STRING)
    private OrderStatus status;

    @Enumerated(EnumType.STRING)
    @Column(name = "refund_status")
    private RefundStatus refundStatus = RefundStatus.NONE;

    @Column(name = "subtotal_paise")
    private long subtotalPaise;

    @Column(name = "shipping_paise")
    private long shippingPaise;

    @Column(name = "gst_included_paise")
    private long gstIncludedPaise;

    @Column(name = "total_paise")
    private long totalPaise;

    @Column(name = "payment_token")
    private String paymentToken;

    @Column(name = "payment_id")
    private String paymentId;

    @Column(name = "card_brand")
    private String cardBrand;

    @Column(name = "card_last4")
    private String cardLast4;

    @Column(name = "failure_reason")
    private String failureReason;

    @Column(name = "cancel_reason")
    private String cancelReason;

    @Column(name = "return_reason")
    private String returnReason;

    @Column(name = "return_rejection_reason")
    private String returnRejectionReason;

    @Embedded
    private ShippingAddress shippingAddress;

    private String courier;

    @Column(name = "tracking_number")
    private String trackingNumber;

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("id")
    private List<OrderItem> items = new ArrayList<>();

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("id")
    private List<ReturnRequest> returnRequests = new ArrayList<>();

    @Column(name = "created_at")
    private Instant createdAt;

    @Column(name = "updated_at")
    private Instant updatedAt;

    @Column(name = "paid_at")
    private Instant paidAt;

    @Column(name = "shipped_at")
    private Instant shippedAt;

    @Column(name = "out_for_delivery_at")
    private Instant outForDeliveryAt;

    @Column(name = "delivered_at")
    private Instant deliveredAt;

    @Column(name = "return_window_ends_at")
    private Instant returnWindowEndsAt;

    @Column(name = "cancelled_at")
    private Instant cancelledAt;

    @Column(name = "return_requested_at")
    private Instant returnRequestedAt;

    @Column(name = "returned_at")
    private Instant returnedAt;

    @Column(name = "refunded_at")
    private Instant refundedAt;

    protected ShopOrder() {
    }

    /** A new order waiting for payment. Prices come from the stock reservation, never from the cart. */
    public static ShopOrder placeNew(String userId, String customerEmail, String customerName,
                                     ShippingAddress address, String paymentToken,
                                     List<OrderItem> items, Instant now) {
        ShopOrder order = new ShopOrder();
        order.userId = userId;
        order.customerEmail = customerEmail;
        order.customerName = customerName;
        order.shippingAddress = address;
        order.paymentToken = paymentToken;
        order.status = OrderStatus.PENDING_PAYMENT;
        for (OrderItem item : items) {
            item.attachTo(order);
            order.items.add(item);
        }

        long subtotal = items.stream().mapToLong(OrderItem::lineTotalPaise).sum();
        Pricing pricing = Pricing.forSubtotal(subtotal);
        order.subtotalPaise = pricing.subtotalPaise();
        order.shippingPaise = pricing.shippingPaise();
        order.gstIncludedPaise = pricing.gstIncludedPaise();
        order.totalPaise = pricing.totalPaise();

        order.createdAt = now;
        order.updatedAt = now;
        return order;
    }

    // ---------- Payment results, from the payments service ----------

    public void markPaid(String paymentId, String cardBrand, String cardLast4, Instant now) {
        requireStatus(OrderStatus.PENDING_PAYMENT, "Only orders waiting for payment can be marked paid");
        this.status = OrderStatus.PAID;
        this.paymentId = paymentId;
        this.cardBrand = cardBrand;
        this.cardLast4 = cardLast4;
        this.paidAt = now;
        this.updatedAt = now;
    }

    /**
     * A failed payment ends the order, and orders sends ORDER_CANCELLED for it, so the time
     * goes in cancelledAt. The order page shows it next to "Payment failed".
     */
    public void markPaymentFailed(String reason, Instant now) {
        requireStatus(OrderStatus.PENDING_PAYMENT, "Only orders waiting for payment can fail payment");
        this.status = OrderStatus.PAYMENT_FAILED;
        this.failureReason = reason;
        this.cancelledAt = now;
        this.updatedAt = now;
    }

    public void markRefunded(Instant now) {
        if (refundStatus != RefundStatus.PENDING) {
            throw new OrderStateException("Only orders with a refund in progress can be marked refunded");
        }
        this.refundStatus = RefundStatus.REFUNDED;
        this.refundedAt = now;
        this.updatedAt = now;
    }

    // ---------- Customer and admin actions ----------

    public boolean canCancel() {
        return status == OrderStatus.PAID;
    }

    /** Cancels a paid order. The money goes back, so the refund starts as PENDING. */
    public void cancel(String reason, Instant now) {
        requireStatus(OrderStatus.PAID, "Only paid orders can be cancelled");
        this.status = OrderStatus.CANCELLED;
        this.cancelReason = reason;
        this.cancelledAt = now;
        this.refundStatus = RefundStatus.PENDING;
        this.updatedAt = now;
    }

    // ---------- Shipping updates, from the shipping service ----------

    public void ship(String courier, String trackingNumber, Instant now) {
        requireStatus(OrderStatus.PAID, "Only paid orders can be shipped");
        this.status = OrderStatus.SHIPPED;
        this.courier = courier;
        this.trackingNumber = trackingNumber;
        this.shippedAt = now;
        this.updatedAt = now;
    }

    public void markOutForDelivery(Instant now) {
        requireStatus(OrderStatus.SHIPPED, "Only shipped orders can go out for delivery");
        this.status = OrderStatus.OUT_FOR_DELIVERY;
        this.outForDeliveryAt = now;
        this.updatedAt = now;
    }

    /**
     * Marks the order delivered and fixes its last day to return. The window comes from the
     * shop setting at this moment, so a later change to the setting does not move this order.
     */
    public void deliver(Instant now, Duration returnWindow) {
        requireStatus(OrderStatus.OUT_FOR_DELIVERY, "Only orders out for delivery can be marked delivered");
        this.status = OrderStatus.DELIVERED;
        this.deliveredAt = now;
        this.returnWindowEndsAt = now.plus(returnWindow);
        this.updatedAt = now;
    }

    // ---------- Returns ----------

    /**
     * A delivered order can be returned up to its last day to return. An earlier rejected
     * request does not count against it, so only the window decides.
     */
    public boolean canReturn(Instant now) {
        return status == OrderStatus.DELIVERED
                && returnWindowEndsAt != null
                && !now.isAfter(returnWindowEndsAt);
    }

    /**
     * Gives a delivered order more days to return. The days count from the current last day,
     * or from now when that day has already passed, so an extension always helps the customer.
     */
    public void extendReturnWindow(int days, Instant now) {
        requireStatus(OrderStatus.DELIVERED, "Only delivered orders can get more days to return");
        Instant start = returnWindowEndsAt == null || returnWindowEndsAt.isBefore(now) ? now : returnWindowEndsAt;
        this.returnWindowEndsAt = start.plus(Duration.ofDays(days));
        this.updatedAt = now;
    }

    /**
     * Sets the last day to return to an exact time, for the staff test tool. A time in the
     * past closes the window at once, a time in the future opens it until then.
     */
    public void setReturnDeadline(Instant deadline, Instant now) {
        requireStatus(OrderStatus.DELIVERED, "Only delivered orders can have their return deadline changed");
        this.returnWindowEndsAt = deadline;
        this.updatedAt = now;
    }

    /**
     * Opens a new return request. The order's returnReason and returnRejectionReason always
     * describe the latest request, so a new request clears the old rejection reason.
     */
    public void requestReturn(String reason, Instant now) {
        requireStatus(OrderStatus.DELIVERED, "Only delivered orders can be returned");
        if (returnWindowEndsAt == null || now.isAfter(returnWindowEndsAt)) {
            throw new OrderStateException("The return window for this order closed on "
                    + formatIndiaDeadline(returnWindowEndsAt == null ? deliveredAt : returnWindowEndsAt));
        }
        returnRequests.add(new ReturnRequest(this, reason, now));
        this.status = OrderStatus.RETURN_REQUESTED;
        this.returnReason = reason;
        this.returnRejectionReason = null;
        this.returnRequestedAt = now;
        this.updatedAt = now;
    }

    public void approveReturn(Instant now) {
        requireStatus(OrderStatus.RETURN_REQUESTED, "Only orders with a return request can be approved");
        pendingReturnRequest().approve(now);
        this.status = OrderStatus.RETURNED;
        this.returnedAt = now;
        this.refundStatus = RefundStatus.PENDING;
        this.updatedAt = now;
    }

    /** Sends the order back to DELIVERED, so the customer can ask again while the window is open. */
    public void rejectReturn(String reason, Instant now) {
        requireStatus(OrderStatus.RETURN_REQUESTED, "Only orders with a return request can be rejected");
        pendingReturnRequest().reject(reason, now);
        this.status = OrderStatus.DELIVERED;
        this.returnRejectionReason = reason;
        this.updatedAt = now;
    }

    private ReturnRequest pendingReturnRequest() {
        return returnRequests.stream()
                .filter(ReturnRequest::isPending)
                .reduce((first, second) -> second)
                .orElseThrow(() -> new OrderStateException("This order has no return request waiting for a decision"));
    }

    /** A deadline in India time, such as 5 December 2026, 6:30 pm. */
    public static String formatIndiaDeadline(Instant instant) {
        return instant == null ? null : INDIA_DEADLINE.format(instant);
    }

    private void requireStatus(OrderStatus expected, String message) {
        if (status != expected) {
            throw new OrderStateException(message);
        }
    }

    // ---------- Getters ----------

    public Long getId() { return id; }
    public String getUserId() { return userId; }
    public String getCustomerEmail() { return customerEmail; }
    public String getCustomerName() { return customerName; }
    public OrderStatus getStatus() { return status; }
    public RefundStatus getRefundStatus() { return refundStatus; }
    public long getSubtotalPaise() { return subtotalPaise; }
    public long getShippingPaise() { return shippingPaise; }
    public long getGstIncludedPaise() { return gstIncludedPaise; }
    public long getTotalPaise() { return totalPaise; }
    public String getPaymentToken() { return paymentToken; }
    public String getPaymentId() { return paymentId; }
    public String getCardBrand() { return cardBrand; }
    public String getCardLast4() { return cardLast4; }
    public String getFailureReason() { return failureReason; }
    public String getCancelReason() { return cancelReason; }
    public String getReturnReason() { return returnReason; }
    public String getReturnRejectionReason() { return returnRejectionReason; }
    public ShippingAddress getShippingAddress() { return shippingAddress; }
    public String getCourier() { return courier; }
    public String getTrackingNumber() { return trackingNumber; }
    public List<OrderItem> getItems() { return items; }
    public List<ReturnRequest> getReturnRequests() { return returnRequests; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public Instant getPaidAt() { return paidAt; }
    public Instant getShippedAt() { return shippedAt; }
    public Instant getOutForDeliveryAt() { return outForDeliveryAt; }
    public Instant getDeliveredAt() { return deliveredAt; }
    public Instant getReturnWindowEndsAt() { return returnWindowEndsAt; }
    public Instant getCancelledAt() { return cancelledAt; }
    public Instant getReturnRequestedAt() { return returnRequestedAt; }
    public Instant getReturnedAt() { return returnedAt; }
    public Instant getRefundedAt() { return refundedAt; }
}
