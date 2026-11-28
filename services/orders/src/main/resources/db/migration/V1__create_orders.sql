CREATE TABLE orders (
    id                      BIGSERIAL PRIMARY KEY,
    user_id                 VARCHAR(64)  NOT NULL,
    customer_email          VARCHAR(255) NOT NULL,
    customer_name           VARCHAR(255) NOT NULL,
    status                  VARCHAR(32)  NOT NULL,
    refund_status           VARCHAR(16)  NOT NULL DEFAULT 'NONE',

    subtotal_paise          BIGINT NOT NULL,
    shipping_paise          BIGINT NOT NULL,
    gst_included_paise      BIGINT NOT NULL,
    total_paise             BIGINT NOT NULL,

    payment_token           VARCHAR(128) NOT NULL,
    payment_id              VARCHAR(128),
    card_brand              VARCHAR(32),
    card_last4              VARCHAR(4),

    failure_reason          TEXT,
    cancel_reason           TEXT,
    return_reason           TEXT,
    return_rejection_reason TEXT,

    ship_full_name          VARCHAR(255) NOT NULL,
    ship_phone              VARCHAR(20)  NOT NULL,
    ship_line1              VARCHAR(255) NOT NULL,
    ship_line2              VARCHAR(255) NOT NULL DEFAULT '',
    ship_city               VARCHAR(100) NOT NULL,
    ship_state              VARCHAR(100) NOT NULL,
    ship_pincode            VARCHAR(6)   NOT NULL,

    created_at              TIMESTAMPTZ NOT NULL,
    updated_at              TIMESTAMPTZ NOT NULL,
    paid_at                 TIMESTAMPTZ,
    shipped_at              TIMESTAMPTZ,
    delivered_at            TIMESTAMPTZ,
    cancelled_at            TIMESTAMPTZ,
    return_requested_at     TIMESTAMPTZ,
    returned_at             TIMESTAMPTZ,
    refunded_at             TIMESTAMPTZ
);

CREATE INDEX orders_user_created_idx ON orders (user_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status);
CREATE INDEX orders_created_idx ON orders (created_at);
CREATE INDEX orders_paid_idx ON orders (paid_at);

CREATE TABLE order_items (
    id               BIGSERIAL PRIMARY KEY,
    order_id         BIGINT       NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
    product_id       VARCHAR(32)  NOT NULL,
    product_name     VARCHAR(255) NOT NULL,
    unit_price_paise BIGINT       NOT NULL,
    quantity         INTEGER      NOT NULL CHECK (quantity > 0)
);

CREATE INDEX order_items_order_idx ON order_items (order_id);

-- Kafka can deliver the same event twice. Every event id handled is stored here,
-- so a repeat is skipped instead of applied again.
CREATE TABLE processed_events (
    event_id     VARCHAR(64) PRIMARY KEY,
    event_type   VARCHAR(64) NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL
);
