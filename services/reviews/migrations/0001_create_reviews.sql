-- One row per product a customer received, one per delivered order. A row here
-- is what lets that customer review that product.
CREATE TABLE purchases (
    user_id      TEXT        NOT NULL,
    product_id   TEXT        NOT NULL,
    order_id     BIGINT      NOT NULL,
    product_name TEXT        NOT NULL,
    delivered_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, product_id, order_id)
);

-- One review per customer per product. The unique index turns a second one,
-- even from two requests at the same moment, into an error.
CREATE TABLE reviews (
    id            BIGSERIAL   PRIMARY KEY,
    product_id    TEXT        NOT NULL,
    product_name  TEXT        NOT NULL,
    user_id       TEXT        NOT NULL,
    order_id      BIGINT      NOT NULL,
    author_name   TEXT        NOT NULL,
    author_email  TEXT        NOT NULL,
    rating        SMALLINT    NOT NULL CHECK (rating BETWEEN 1 AND 5),
    title         TEXT        NOT NULL,
    body          TEXT        NOT NULL,
    status        TEXT        NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
    hidden_reason TEXT,
    hidden_at     TIMESTAMPTZ,
    hidden_by     TEXT,
    created_at    TIMESTAMPTZ NOT NULL,
    edited_at     TIMESTAMPTZ,
    UNIQUE (user_id, product_id)
);

-- The product page and the product cards read visible reviews of one product.
CREATE INDEX reviews_visible_by_product_idx ON reviews (product_id, created_at DESC, id DESC) WHERE status = 'VISIBLE';
-- The staff list, newest first, with or without filters.
CREATE INDEX reviews_created_idx ON reviews (created_at DESC, id DESC);

-- Kafka can deliver the same order event twice. Every event id handled is kept
-- here, so a repeat is skipped.
CREATE TABLE processed_events (
    event_id     TEXT PRIMARY KEY,
    event_type   TEXT        NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL
);
