-- Events wait here until the relay sends them to Kafka.
--
-- An order change and its events are written in the same transaction, so either both
-- are saved or neither is. The relay then sends unsent rows in id order and stamps sent_at.
CREATE TABLE outbox_events (
    id          BIGSERIAL PRIMARY KEY,
    event_id    VARCHAR(64)  NOT NULL UNIQUE,
    topic       VARCHAR(64)  NOT NULL,
    message_key VARCHAR(64)  NOT NULL,
    event_type  VARCHAR(64)  NOT NULL,
    payload     TEXT         NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL,
    sent_at     TIMESTAMPTZ
);

-- The relay only ever looks for unsent rows, so index just those.
CREATE INDEX outbox_events_unsent_idx ON outbox_events (id) WHERE sent_at IS NULL;
