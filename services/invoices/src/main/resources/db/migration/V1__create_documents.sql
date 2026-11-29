-- Document numbers. One sequence per kind, so invoices and credit notes each
-- count 1, 2, 3 on their own. A sequence hands out a number even when the
-- transaction that took it fails, so a failed write can leave a gap.
CREATE SEQUENCE invoice_number_seq;
CREATE SEQUENCE credit_note_number_seq;

-- One row per PDF. The PDF itself lives in the INVOICE_DIR folder at
-- file_path, which is relative to that folder.
CREATE TABLE documents (
    number         TEXT        PRIMARY KEY,
    kind           TEXT        NOT NULL CHECK (kind IN ('INVOICE', 'CREDIT_NOTE')),
    order_id       BIGINT      NOT NULL,
    user_id        TEXT        NOT NULL,
    customer_name  TEXT        NOT NULL,
    customer_email TEXT        NOT NULL,
    amount_paise   BIGINT      NOT NULL CHECK (amount_paise >= 0),
    -- For a credit note, the invoice it cancels.
    invoice_number TEXT        REFERENCES documents (number),
    file_path      TEXT        NOT NULL UNIQUE,
    size_bytes     BIGINT      NOT NULL,
    sha256         TEXT        NOT NULL,
    issued_at      TIMESTAMPTZ NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL,
    -- One invoice and at most one credit note per order, even if two events
    -- for the same order arrive at the same moment.
    UNIQUE (order_id, kind)
);

-- The customer's own list, newest first.
CREATE INDEX documents_by_user_idx ON documents (user_id, issued_at DESC, number DESC);
-- The staff list, newest first, with or without filters.
CREATE INDEX documents_issued_idx ON documents (issued_at DESC, number DESC);

-- Kafka can deliver the same order event twice. Every event id handled is kept
-- here, so a repeat is skipped.
CREATE TABLE processed_events (
    event_id     TEXT        PRIMARY KEY,
    event_type   TEXT        NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL
);
