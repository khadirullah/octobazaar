-- A customer may ask for a return many times while the return window is open,
-- for example again after a rejection. Each request gets its own row.
CREATE TABLE return_requests (
    id               BIGSERIAL PRIMARY KEY,
    order_id         BIGINT      NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
    reason           TEXT        NOT NULL,
    status           VARCHAR(16) NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    requested_at     TIMESTAMPTZ NOT NULL,
    decided_at       TIMESTAMPTZ,
    rejection_reason TEXT
);

CREATE INDEX return_requests_order_idx ON return_requests (order_id);

-- An order can wait on at most one decision at a time.
CREATE UNIQUE INDEX return_requests_one_pending_idx ON return_requests (order_id) WHERE status = 'PENDING';

-- Orders that already had a return request keep it as their first row.
INSERT INTO return_requests (order_id, reason, status, requested_at, decided_at, rejection_reason)
SELECT id,
       return_reason,
       CASE
           WHEN status = 'RETURN_REQUESTED' THEN 'PENDING'
           WHEN status = 'RETURNED' THEN 'APPROVED'
           ELSE 'REJECTED'
       END,
       COALESCE(return_requested_at, updated_at),
       CASE
           WHEN status = 'RETURN_REQUESTED' THEN NULL
           WHEN status = 'RETURNED' THEN COALESCE(returned_at, updated_at)
           ELSE updated_at
       END,
       CASE WHEN status IN ('RETURN_REQUESTED', 'RETURNED') THEN NULL ELSE return_rejection_reason END
  FROM orders
 WHERE return_reason IS NOT NULL;
