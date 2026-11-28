package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/khadirullah/octobazaar/services/shipping/internal/outbox"
)

// relayLockKey is the PostgreSQL advisory lock the relay takes on each run.
// Only the instance holding it sends, so two replicas never send the same rows.
const relayLockKey = 6_200_402

type outboxBatch struct {
	tx pgx.Tx
}

func (s *Store) WithRelayLock(ctx context.Context, work func(ctx context.Context, batch outbox.Batch) error) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)

	// The transaction-level lock ends with the transaction, even if the process dies.
	var locked bool
	if err := tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock($1)", relayLockKey).Scan(&locked); err != nil {
		return false, err
	}
	if !locked {
		return false, nil
	}

	if err := work(ctx, outboxBatch{tx: tx}); err != nil {
		return true, err
	}
	return true, tx.Commit(ctx)
}

func (b outboxBatch) Pending(ctx context.Context, limit int) ([]outbox.Event, error) {
	rows, err := b.tx.Query(ctx, `SELECT id, event_id, topic, message_key, event_type, payload, created_at
		FROM outbox_events WHERE sent_at IS NULL ORDER BY id LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var pending []outbox.Event
	for rows.Next() {
		var event outbox.Event
		var payload string
		if err := rows.Scan(&event.ID, &event.EventID, &event.Topic, &event.Key, &event.Type, &payload, &event.CreatedAt); err != nil {
			return nil, err
		}
		event.Payload = []byte(payload)
		pending = append(pending, event)
	}
	return pending, rows.Err()
}

func (b outboxBatch) MarkSent(ctx context.Context, id int64, sentAt time.Time) error {
	_, err := b.tx.Exec(ctx, "UPDATE outbox_events SET sent_at = $2 WHERE id = $1", id, sentAt.UTC())
	return err
}

func (s *Store) CountPending(ctx context.Context) (int64, error) {
	var count int64
	err := s.pool.QueryRow(ctx, "SELECT COUNT(*) FROM outbox_events WHERE sent_at IS NULL").Scan(&count)
	return count, err
}

func (s *Store) DeleteSentBefore(ctx context.Context, before time.Time) (int64, error) {
	tag, err := s.pool.Exec(ctx, "DELETE FROM outbox_events WHERE sent_at IS NOT NULL AND sent_at < $1", before.UTC())
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
