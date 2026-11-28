package com.octobazaar.orders.events;

/** The events orders writes to the order-events topic. See docs/events.md. */
public enum OrderEventType {
    ORDER_CREATED,
    ORDER_PAID,
    ORDER_CANCELLED,
    ORDER_SHIPPED,
    ORDER_OUT_FOR_DELIVERY,
    ORDER_DELIVERED,
    RETURN_WINDOW_EXTENDED,
    RETURN_WINDOW_CHANGED,
    RETURN_REQUESTED,
    RETURN_APPROVED,
    RETURN_REJECTED,
    REFUND_REQUESTED,
    ORDER_REFUNDED
}
