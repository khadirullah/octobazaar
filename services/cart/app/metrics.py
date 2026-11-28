"""Prometheus metrics for the cart service."""

from prometheus_client import Counter, Histogram

HTTP_REQUESTS = Counter(
    "http_requests_total",
    "HTTP requests handled, by method, route and status code",
    ["method", "route", "status"],
)

HTTP_DURATION = Histogram(
    "http_request_duration_seconds",
    "Time spent handling HTTP requests",
    ["method", "route"],
    buckets=[0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
)

CART_CHANGES = Counter(
    "cart_changes_total",
    "Changes made to carts, by action",
    ["action"],
)
