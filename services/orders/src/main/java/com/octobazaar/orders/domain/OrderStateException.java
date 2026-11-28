package com.octobazaar.orders.domain;

/** Thrown when an action is not allowed from the order's current status. */
public class OrderStateException extends RuntimeException {

    public OrderStateException(String message) {
        super(message);
    }
}
