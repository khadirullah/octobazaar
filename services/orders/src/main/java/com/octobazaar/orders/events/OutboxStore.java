package com.octobazaar.orders.events;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Reads and writes the outbox_events table with plain SQL.
 *
 * Every method runs in the caller's transaction. JdbcTemplate shares the connection
 * that the JPA transaction already holds, so an outbox row commits together with the
 * order change that caused it.
 */
@Component
public class OutboxStore {

    /** Any fixed number works, as long as nothing else in this database uses it as a lock key. */
    static final long RELAY_LOCK_KEY = 4_200_917L;

    private final JdbcTemplate jdbc;

    public OutboxStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void add(String eventId, String topic, String messageKey, String eventType, String payload, Instant createdAt) {
        jdbc.update("""
                INSERT INTO outbox_events (event_id, topic, message_key, event_type, payload, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """, eventId, topic, messageKey, eventType, payload, Timestamp.from(createdAt));
    }

    /**
     * Takes a lock that PostgreSQL releases when the transaction ends.
     * Returns false straight away when another orders instance holds it.
     */
    public boolean tryLockRelay() {
        Boolean locked = jdbc.queryForObject("SELECT pg_try_advisory_xact_lock(?)", Boolean.class, RELAY_LOCK_KEY);
        return Boolean.TRUE.equals(locked);
    }

    public List<OutboxEvent> findUnsent(int limit) {
        return jdbc.query("""
                SELECT id, event_id, topic, message_key, event_type, payload
                FROM outbox_events
                WHERE sent_at IS NULL
                ORDER BY id
                LIMIT ?
                """,
                (row, rowNumber) -> new OutboxEvent(
                        row.getLong("id"),
                        row.getString("event_id"),
                        row.getString("topic"),
                        row.getString("message_key"),
                        row.getString("event_type"),
                        row.getString("payload")),
                limit);
    }

    public void markSent(long id, Instant sentAt) {
        jdbc.update("UPDATE outbox_events SET sent_at = ? WHERE id = ?", Timestamp.from(sentAt), id);
    }

    public long countUnsent() {
        Long count = jdbc.queryForObject("SELECT COUNT(*) FROM outbox_events WHERE sent_at IS NULL", Long.class);
        return count == null ? 0 : count;
    }

    public int deleteSentBefore(Instant cutoff) {
        return jdbc.update("DELETE FROM outbox_events WHERE sent_at IS NOT NULL AND sent_at < ?", Timestamp.from(cutoff));
    }
}
