// Package outbox sends saved shipment events to Kafka.
//
// Every shipment change saves its event in the outbox_events table in the same
// transaction as the change. The relay here reads unsent rows in id order, sends
// them, and stamps each one as sent once Kafka confirms it. If Kafka refuses a
// row, the relay stops and tries again on its next run, so a later event never
// overtakes an earlier one.
package outbox

import (
	"context"
	"log/slog"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// Event is one row of the outbox table.
type Event struct {
	ID        int64
	EventID   string
	Topic     string
	Key       string
	Type      string
	Payload   []byte
	CreatedAt time.Time
}

// Batch reads and stamps rows inside the relay's transaction.
type Batch interface {
	Pending(ctx context.Context, limit int) ([]Event, error)
	MarkSent(ctx context.Context, id int64, sentAt time.Time) error
}

// Store runs work under the relay lock and answers the housekeeping questions.
type Store interface {
	// WithRelayLock runs work in one transaction that holds the relay lock.
	// It returns false, and skips the work, when another instance holds the lock.
	WithRelayLock(ctx context.Context, work func(ctx context.Context, batch Batch) error) (bool, error)
	CountPending(ctx context.Context) (int64, error)
	DeleteSentBefore(ctx context.Context, before time.Time) (int64, error)
}

// Sender writes one message to Kafka and waits for Kafka to confirm it.
type Sender interface {
	Send(ctx context.Context, topic, key string, value []byte) error
}

type Relay struct {
	store     Store
	sender    Sender
	logger    *slog.Logger
	batchSize int
	interval  time.Duration
	keepSent  time.Duration
	sent      *prometheus.CounterVec
	now       func() time.Time

	// A problem that lasts, such as the database being down, would otherwise log
	// twice a second. It is logged once, then again every 30 seconds while it lasts.
	lastProblemLog time.Time
	problemsSince  int
}

func NewRelay(store Store, sender Sender, logger *slog.Logger, registry prometheus.Registerer) *Relay {
	relay := &Relay{
		store:     store,
		sender:    sender,
		logger:    logger,
		batchSize: 100,
		interval:  500 * time.Millisecond,
		keepSent:  7 * 24 * time.Hour,
		now:       time.Now,
		sent: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "shipping_outbox_sent_events_total",
			Help: "Shipment events the relay sent to Kafka, by type",
		}, []string{"type"}),
	}

	pending := prometheus.NewGaugeFunc(prometheus.GaugeOpts{
		Name: "shipping_outbox_pending_events",
		Help: "Shipment events saved but not yet sent to Kafka. A growing number means Kafka cannot be reached. -1 means the database cannot be reached",
	}, func() float64 {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		count, err := store.CountPending(ctx)
		if err != nil {
			return -1
		}
		return float64(count)
	})

	if registry != nil {
		registry.MustRegister(relay.sent, pending)
	}
	return relay
}

// RunOnce sends what is waiting and returns how many rows it sent.
// sendErr is the Kafka error that stopped the run early, if any.
func (r *Relay) RunOnce(ctx context.Context) (sentCount int, sendErr error, err error) {
	_, err = r.store.WithRelayLock(ctx, func(ctx context.Context, batch Batch) error {
		pending, err := batch.Pending(ctx, r.batchSize)
		if err != nil {
			return err
		}
		for _, event := range pending {
			if err := r.sender.Send(ctx, event.Topic, event.Key, event.Payload); err != nil {
				// Keep the stamps made so far. Stop here so the order stays intact.
				sendErr = err
				return nil
			}
			if err := batch.MarkSent(ctx, event.ID, r.now()); err != nil {
				return err
			}
			r.sent.WithLabelValues(event.Type).Inc()
			sentCount++
		}
		return nil
	})
	return sentCount, sendErr, err
}

// Run sends waiting events every half second and deletes old sent rows once an hour,
// until ctx is cancelled.
func (r *Relay) Run(ctx context.Context) {
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	nextCleanup := r.now().Add(time.Hour)

	for {
		select {
		case <-ctx.Done():
			r.logger.Info("outbox relay stopped")
			return
		case <-ticker.C:
		}

		sentCount, sendErr, err := r.RunOnce(ctx)
		if sentCount > 0 {
			r.logger.Info("sent shipment events", "count", sentCount)
		}
		switch {
		case ctx.Err() != nil:
		case err != nil:
			r.logProblem(slog.LevelError, "outbox relay run failed", err)
		case sendErr != nil:
			r.logProblem(slog.LevelWarn, "Kafka refused a shipment event, will try again", sendErr)
		default:
			r.problemsSince = 0
			r.lastProblemLog = time.Time{}
		}

		if r.now().After(nextCleanup) {
			nextCleanup = r.now().Add(time.Hour)
			deleted, err := r.store.DeleteSentBefore(ctx, r.now().Add(-r.keepSent))
			if err != nil {
				r.logger.Error("could not delete old sent events", "error", err.Error())
			} else if deleted > 0 {
				r.logger.Info("deleted old sent events", "count", deleted)
			}
		}
	}
}

func (r *Relay) logProblem(level slog.Level, message string, err error) {
	r.problemsSince++
	if r.now().Sub(r.lastProblemLog) < 30*time.Second {
		return
	}
	r.logger.Log(context.Background(), level, message, "error", err.Error(), "failedRunsSinceLastLog", r.problemsSince)
	r.lastProblemLog = r.now()
	r.problemsSince = 0
}
