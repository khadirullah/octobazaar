"""Prometheus metrics, served at /metrics."""

from prometheus_client import Counter, Histogram

EMAILS_SENT = Counter(
    "notifications_emails_sent_total",
    "Emails the mail server accepted, by kind",
    ["kind"],
)

EMAILS_FAILED = Counter(
    "notifications_emails_failed_total",
    "Emails that could not be sent, by kind",
    ["kind"],
)

KAFKA_EVENTS = Counter(
    "notifications_kafka_events_total",
    "Events read from order-events, by type and result",
    ["type", "result"],
)

HTTP_REQUESTS = Counter(
    "http_requests_total",
    "HTTP requests handled, by method, route and status code",
    ["method", "route", "status"],
)

HTTP_DURATION = Histogram(
    "http_request_duration_seconds",
    "Time spent handling HTTP requests",
    ["method", "route"],
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
)
