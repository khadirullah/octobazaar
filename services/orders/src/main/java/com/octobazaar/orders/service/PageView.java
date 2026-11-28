package com.octobazaar.orders.service;

import java.util.List;

/** One page of a list, with the totals the apps need for page buttons. */
public record PageView<T>(List<T> items, int page, int pageSize, long total, int totalPages) {
}
