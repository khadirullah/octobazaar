package com.octobazaar.orders.api;

import org.springframework.http.HttpStatus;

/** Order ids travel as strings. Anything that is not a number cannot be an order. */
final class OrderIds {

    private OrderIds() {
    }

    static long parse(String id) {
        try {
            return Long.parseLong(id);
        } catch (NumberFormatException notANumber) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Order not found");
        }
    }
}
