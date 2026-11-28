package outbox

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"
)

type fakeStore struct {
	locked  bool
	pending []Event
	sentIDs []int64
}

func (s *fakeStore) WithRelayLock(ctx context.Context, work func(context.Context, Batch) error) (bool, error) {
	if !s.locked {
		return false, nil
	}
	return true, work(ctx, s)
}

func (s *fakeStore) Pending(ctx context.Context, limit int) ([]Event, error) {
	var unsent []Event
	for _, event := range s.pending {
		if !s.isSent(event.ID) {
			unsent = append(unsent, event)
		}
	}
	if len(unsent) > limit {
		unsent = unsent[:limit]
	}
	return unsent, nil
}

func (s *fakeStore) MarkSent(ctx context.Context, id int64, sentAt time.Time) error {
	s.sentIDs = append(s.sentIDs, id)
	return nil
}

func (s *fakeStore) isSent(id int64) bool {
	for _, sent := range s.sentIDs {
		if sent == id {
			return true
		}
	}
	return false
}

func (s *fakeStore) CountPending(ctx context.Context) (int64, error) {
	return int64(len(s.pending) - len(s.sentIDs)), nil
}

func (s *fakeStore) DeleteSentBefore(ctx context.Context, before time.Time) (int64, error) {
	return 0, nil
}

type fakeSender struct {
	payloads []string
	failOnID string
}

func (s *fakeSender) Send(ctx context.Context, topic, key string, value []byte) error {
	if string(value) == s.failOnID {
		return errors.New("broker not available")
	}
	s.payloads = append(s.payloads, string(value))
	return nil
}

func threeEvents() []Event {
	return []Event{
		{ID: 1, Topic: "shipment-events", Key: "10", Type: "SHIPMENT_SHIPPED", Payload: []byte("e1")},
		{ID: 2, Topic: "shipment-events", Key: "10", Type: "SHIPMENT_OUT_FOR_DELIVERY", Payload: []byte("e2")},
		{ID: 3, Topic: "shipment-events", Key: "10", Type: "SHIPMENT_DELIVERED", Payload: []byte("e3")},
	}
}

func newTestRelay(store Store, sender Sender) *Relay {
	return NewRelay(store, sender, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)
}

func TestRelaySendsInIDOrderAndStampsEach(t *testing.T) {
	store := &fakeStore{locked: true, pending: threeEvents()}
	sender := &fakeSender{}

	sent, sendErr, err := newTestRelay(store, sender).RunOnce(context.Background())

	if err != nil || sendErr != nil {
		t.Fatalf("unexpected errors: %v, %v", err, sendErr)
	}
	if sent != 3 {
		t.Fatalf("sent %d events, want 3", sent)
	}
	if got := len(sender.payloads); got != 3 || sender.payloads[0] != "e1" || sender.payloads[2] != "e3" {
		t.Fatalf("sent in the wrong order: %v", sender.payloads)
	}
	if len(store.sentIDs) != 3 || store.sentIDs[0] != 1 || store.sentIDs[2] != 3 {
		t.Fatalf("stamped %v, want [1 2 3]", store.sentIDs)
	}
}

func TestRelayStopsAtTheFirstRefusalAndKeepsEarlierStamps(t *testing.T) {
	store := &fakeStore{locked: true, pending: threeEvents()}
	sender := &fakeSender{failOnID: "e2"}

	sent, sendErr, err := newTestRelay(store, sender).RunOnce(context.Background())

	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if sendErr == nil {
		t.Fatal("expected the Kafka refusal to be reported")
	}
	if sent != 1 || len(store.sentIDs) != 1 || store.sentIDs[0] != 1 {
		t.Fatalf("sent %d and stamped %v, want only event 1", sent, store.sentIDs)
	}
	if len(sender.payloads) != 1 {
		t.Fatalf("event 3 overtook event 2: %v", sender.payloads)
	}
}

func TestRelaySendsTheRestOnTheNextRun(t *testing.T) {
	store := &fakeStore{locked: true, pending: threeEvents()}
	sender := &fakeSender{failOnID: "e2"}
	relay := newTestRelay(store, sender)

	relay.RunOnce(context.Background())
	sender.failOnID = ""
	sent, _, _ := relay.RunOnce(context.Background())

	if sent != 2 || len(store.sentIDs) != 3 {
		t.Fatalf("second run sent %d, stamped %v", sent, store.sentIDs)
	}
}

func TestRelayDoesNothingWithoutTheLock(t *testing.T) {
	store := &fakeStore{locked: false, pending: threeEvents()}
	sender := &fakeSender{}

	sent, _, err := newTestRelay(store, sender).RunOnce(context.Background())

	if err != nil || sent != 0 || len(sender.payloads) != 0 || len(store.sentIDs) != 0 {
		t.Fatalf("relay worked without the lock: sent %d, keys %v, err %v", sent, sender.payloads, err)
	}
}

func TestALastingProblemIsLoggedOnceEvery30Seconds(t *testing.T) {
	var lines int
	logger := slog.New(slog.NewTextHandler(countingWriter{&lines}, nil))
	relay := NewRelay(&fakeStore{}, &fakeSender{}, logger, nil)
	clock := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	relay.now = func() time.Time { return clock }

	for i := 0; i < 60; i++ { // 30 seconds of runs, two a second
		relay.logProblem(slog.LevelError, "outbox relay run failed", errors.New("database down"))
		clock = clock.Add(500 * time.Millisecond)
	}
	if lines != 1 {
		t.Fatalf("logged %d lines in 30 seconds, want 1", lines)
	}

	relay.logProblem(slog.LevelError, "outbox relay run failed", errors.New("database down"))
	if lines != 2 {
		t.Fatalf("logged %d lines after 30 seconds, want 2", lines)
	}
}

type countingWriter struct{ lines *int }

func (w countingWriter) Write(b []byte) (int, error) {
	*w.lines++
	return len(b), nil
}
