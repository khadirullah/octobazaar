package com.octobazaar.orders.domain;

/** Where one return request stands. A new request starts as PENDING until an admin decides. */
public enum ReturnRequestStatus {
    PENDING,
    APPROVED,
    REJECTED
}
