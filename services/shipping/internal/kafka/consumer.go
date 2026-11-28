// Package kafka reads order-events and writes shipment-events.
package kafka

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/khadirullah/octobazaar/services/shipping/internal/events"
	"github.com/khadirullah/octobazaar/services/shipping/internal/store"
)

// Handler applies one order event. It returns false for an event handled before.
type Handler interface {
	HandleOrderEvent(ctx context.Context, envelope events.Envelope, now time.Time) (bool, error)
}

type Consumer struct {
	client  *kgo.Client
	handler Handler
	logger  *slog.Logger
	handled *prometheus.CounterVec
}

func New(brokers []string, handler Handler, logger *slog.Logger, registry prometheus.Registerer) (*Consumer, error) {
	client, err := kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.ClientID("shipping"),
		kgo.ConsumerGroup("shipping"),
		kgo.ConsumeTopics(events.OrderEventsTopic),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()),
		// Offsets are committed by hand, only after the database work is done.
		kgo.DisableAutoCommit(),
	)
	if err != nil {
		return nil, err
	}

	handled := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "shipping_kafka_events_total",
		Help: "Order events read from Kafka, by type and result",
	}, []string{"type", "result"})
	registry.MustRegister(handled)

	return &Consumer{client: client, handler: handler, logger: logger, handled: handled}, nil
}

// Run reads until ctx is cancelled.
func (c *Consumer) Run(ctx context.Context) {
	c.logger.Info("reading order-events as consumer group shipping")
	for {
		fetches := c.client.PollFetches(ctx)
		if ctx.Err() != nil || fetches.IsClientClosed() {
			return
		}
		fetches.EachError(func(topic string, partition int32, err error) {
			if !errors.Is(err, context.Canceled) {
				c.logger.Warn("Kafka fetch failed", "topic", topic, "partition", partition, "error", err.Error())
			}
		})

		fetches.EachRecord(func(record *kgo.Record) {
			if ctx.Err() != nil {
				return
			}
			if !c.handleWithRetry(ctx, record) {
				return
			}
			if err := c.client.CommitRecords(ctx, record); err != nil && ctx.Err() == nil {
				c.logger.Warn("could not commit the offset, the event may be read again", "offset", record.Offset, "error", err.Error())
			}
		})
	}
}

// handleWithRetry keeps trying while the database is down, so no event is skipped.
// It returns false only when ctx is cancelled before the event was handled.
func (c *Consumer) handleWithRetry(ctx context.Context, record *kgo.Record) bool {
	envelope, err := events.ParseEnvelope(record.Value)
	if err != nil {
		c.logger.Error("skipped a message that is not an event", "offset", record.Offset, "error", err.Error())
		c.handled.WithLabelValues("unknown", "invalid").Inc()
		return true
	}
	if envelope.Type != events.OrderPaid && envelope.Type != events.OrderCancelled {
		c.handled.WithLabelValues(envelope.Type, "ignored").Inc()
		return true
	}

	wait := time.Second
	for {
		applied, err := c.handler.HandleOrderEvent(ctx, envelope, time.Now())
		switch {
		case err == nil && applied:
			c.handled.WithLabelValues(envelope.Type, "applied").Inc()
			c.logger.Info("order event applied", "type", envelope.Type, "orderId", int64(envelope.OrderID))
			return true
		case err == nil:
			c.handled.WithLabelValues(envelope.Type, "duplicate").Inc()
			c.logger.Info("skipped an event already handled", "eventId", envelope.EventID)
			return true
		case errors.Is(err, store.ErrBadEvent):
			c.handled.WithLabelValues(envelope.Type, "invalid").Inc()
			c.logger.Error("skipped an event that cannot be applied", "eventId", envelope.EventID, "error", err.Error())
			return true
		}

		if ctx.Err() != nil {
			return false
		}
		c.logger.Error("could not apply an order event, retrying", "eventId", envelope.EventID, "error", err.Error(), "retryIn", wait.String())
		select {
		case <-ctx.Done():
			return false
		case <-time.After(wait):
		}
		wait = min(wait*2, 30*time.Second)
	}
}

// Close leaves the consumer group, so Kafka hands the partitions to another
// instance at once instead of waiting for the session to time out.
func (c *Consumer) Close() {
	c.client.Close()
}
