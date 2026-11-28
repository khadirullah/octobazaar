-- One shipment per paid order. The order id is unique, so a repeated ORDER_PAID
-- event can never open a second shipment.
CREATE TABLE shipments (
    id                  BIGSERIAL PRIMARY KEY,
    order_id            BIGINT      NOT NULL UNIQUE,
    user_id             TEXT        NOT NULL,
    customer_name       TEXT        NOT NULL,
    customer_email      TEXT        NOT NULL,
    status              TEXT        NOT NULL,
    courier             TEXT,
    tracking_number     TEXT        UNIQUE,
    address             JSONB       NOT NULL,
    items               JSONB       NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL,
    shipped_at          TIMESTAMPTZ,
    out_for_delivery_at TIMESTAMPTZ,
    delivered_at        TIMESTAMPTZ,
    cancelled_at        TIMESTAMPTZ
);

CREATE INDEX shipments_status_created_idx ON shipments (status, created_at, id);
CREATE INDEX shipments_delivered_idx ON shipments (delivered_at);

-- Kafka can deliver the same order event twice. Every event id handled is kept
-- here, so a repeat is skipped.
CREATE TABLE processed_events (
    event_id     TEXT PRIMARY KEY,
    event_type   TEXT        NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL
);

-- Shipment events wait here until the relay sends them to Kafka.
CREATE TABLE outbox_events (
    id          BIGSERIAL PRIMARY KEY,
    event_id    TEXT        NOT NULL UNIQUE,
    topic       TEXT        NOT NULL,
    message_key TEXT        NOT NULL,
    event_type  TEXT        NOT NULL,
    payload     TEXT        NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    sent_at     TIMESTAMPTZ
);

CREATE INDEX outbox_events_unsent_idx ON outbox_events (id) WHERE sent_at IS NULL;
