-- A card token stands in for a card. It never holds the full number or the CVV.
CREATE TABLE card_tokens (
    token           TEXT PRIMARY KEY,
    user_id         TEXT        NOT NULL,
    card_brand      TEXT        NOT NULL,
    card_last4      CHAR(4)     NOT NULL,
    exp_month       INTEGER     NOT NULL,
    exp_year        INTEGER     NOT NULL,
    behaviour       TEXT        NOT NULL,
    status          TEXT        NOT NULL,
    otp_hash        TEXT,
    otp_expires_at  TIMESTAMPTZ,
    otp_attempts    INTEGER     NOT NULL DEFAULT 0,
    otp_sent_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_at         TIMESTAMPTZ
);

CREATE INDEX card_tokens_user_id ON card_tokens (user_id);

-- One payment attempt per order, whether it worked or not.
CREATE TABLE payments (
    id              TEXT PRIMARY KEY,
    order_id        TEXT        NOT NULL UNIQUE,
    user_id         TEXT        NOT NULL,
    token           TEXT        NOT NULL,
    amount_paise    BIGINT      NOT NULL,
    status          TEXT        NOT NULL,
    failure_reason  TEXT,
    card_brand      TEXT,
    card_last4      CHAR(4),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- At most one refund per order.
CREATE TABLE refunds (
    id              TEXT PRIMARY KEY,
    order_id        TEXT        NOT NULL UNIQUE,
    payment_id      TEXT        NOT NULL REFERENCES payments (id),
    amount_paise    BIGINT      NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Kafka can deliver an event twice. Each handled eventId is stored here so a repeat is skipped.
CREATE TABLE processed_events (
    event_id        TEXT PRIMARY KEY,
    event_type      TEXT        NOT NULL,
    processed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
