-- The shipping service now moves orders through shipped, out for delivery and delivered.
-- Orders keeps the courier and tracking number it reports, and the last day to return.
ALTER TABLE orders
    ADD COLUMN courier               VARCHAR(64),
    ADD COLUMN tracking_number       VARCHAR(64),
    ADD COLUMN out_for_delivery_at   TIMESTAMPTZ,
    ADD COLUMN return_window_ends_at TIMESTAMPTZ;

-- Orders delivered before this change had a fixed 7-day window. Keep it.
UPDATE orders
   SET return_window_ends_at = delivered_at + INTERVAL '7 days'
 WHERE delivered_at IS NOT NULL;

-- Shop-wide settings that an admin can change. There is exactly one row.
CREATE TABLE shop_settings (
    id                 SMALLINT    PRIMARY KEY CHECK (id = 1),
    return_window_days INTEGER     NOT NULL CHECK (return_window_days BETWEEN 1 AND 60),
    updated_at         TIMESTAMPTZ NOT NULL
);

INSERT INTO shop_settings (id, return_window_days, updated_at) VALUES (1, 7, now());
