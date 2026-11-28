// Package store keeps shipments, handled events and the outbox in PostgreSQL.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/khadirullah/octobazaar/services/shipping/internal/events"
	"github.com/khadirullah/octobazaar/services/shipping/internal/shipment"
)

type Store struct {
	pool *pgxpool.Pool
}

func New(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

func (s *Store) Ping(ctx context.Context) error {
	return s.pool.Ping(ctx)
}

const shipmentColumns = `id, order_id, user_id, customer_name, customer_email, status, courier,
	tracking_number, address, items, created_at, shipped_at, out_for_delivery_at, delivered_at, cancelled_at`

func scanShipment(row pgx.Row) (shipment.Shipment, error) {
	var s shipment.Shipment
	var status string
	var address, items []byte
	err := row.Scan(&s.ID, &s.OrderID, &s.UserID, &s.CustomerName, &s.CustomerEmail, &status, &s.Courier,
		&s.TrackingNumber, &address, &items, &s.CreatedAt, &s.ShippedAt, &s.OutForDeliveryAt, &s.DeliveredAt, &s.CancelledAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return shipment.Shipment{}, shipment.ErrNotFound
	}
	if err != nil {
		return shipment.Shipment{}, err
	}
	s.Status = shipment.Status(status)
	if err := json.Unmarshal(address, &s.Address); err != nil {
		return shipment.Shipment{}, fmt.Errorf("read address of shipment %d: %w", s.ID, err)
	}
	if err := json.Unmarshal(items, &s.Items); err != nil {
		return shipment.Shipment{}, fmt.Errorf("read items of shipment %d: %w", s.ID, err)
	}
	if s.Items == nil {
		s.Items = []shipment.Item{}
	}
	s.CreatedAt = s.CreatedAt.UTC()
	for _, stamp := range []*time.Time{s.ShippedAt, s.OutForDeliveryAt, s.DeliveredAt, s.CancelledAt} {
		if stamp != nil {
			*stamp = stamp.UTC()
		}
	}
	return s, nil
}

// ---------- Reading ----------

func (s *Store) Get(ctx context.Context, id int64) (shipment.Shipment, error) {
	return scanShipment(s.pool.QueryRow(ctx, "SELECT "+shipmentColumns+" FROM shipments WHERE id = $1", id))
}

// List returns one page, oldest first, so the warehouse packs in the order people paid.
func (s *Store) List(ctx context.Context, status *shipment.Status, page, pageSize int) ([]shipment.Shipment, int, error) {
	where := ""
	args := []any{}
	if status != nil {
		where = "WHERE status = $1"
		args = append(args, string(*status))
	}

	var total int
	if err := s.pool.QueryRow(ctx, "SELECT COUNT(*) FROM shipments "+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	args = append(args, pageSize, (page-1)*pageSize)
	query := fmt.Sprintf("SELECT %s FROM shipments %s ORDER BY created_at, id LIMIT $%d OFFSET $%d",
		shipmentColumns, where, len(args)-1, len(args))
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := []shipment.Shipment{}
	for rows.Next() {
		item, err := scanShipment(rows)
		if err != nil {
			return nil, 0, err
		}
		list = append(list, item)
	}
	return list, total, rows.Err()
}

type Stats struct {
	ReadyToShip    int `json:"readyToShip"`
	Shipped        int `json:"shipped"`
	OutForDelivery int `json:"outForDelivery"`
	DeliveredToday int `json:"deliveredToday"`
}

func (s *Store) Stats(ctx context.Context, startOfToday time.Time) (Stats, error) {
	var stats Stats
	err := s.pool.QueryRow(ctx, `SELECT
			COUNT(*) FILTER (WHERE status = 'READY_TO_SHIP'),
			COUNT(*) FILTER (WHERE status = 'SHIPPED'),
			COUNT(*) FILTER (WHERE status = 'OUT_FOR_DELIVERY'),
			COUNT(*) FILTER (WHERE status = 'DELIVERED' AND delivered_at >= $1)
		FROM shipments`, startOfToday).Scan(&stats.ReadyToShip, &stats.Shipped, &stats.OutForDelivery, &stats.DeliveredToday)
	return stats, err
}

// ---------- Staff actions ----------

// Ship hands the parcel to a courier with a new tracking number.
func (s *Store) Ship(ctx context.Context, id int64, courier string, now time.Time) (shipment.Shipment, error) {
	return s.advance(ctx, id, shipment.ActionShip, now, func(tx pgx.Tx, current *shipment.Shipment) error {
		tracking, err := newUniqueTrackingNumber(ctx, tx)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE shipments SET courier = $2, tracking_number = $3, shipped_at = $4 WHERE id = $1`,
			id, courier, tracking, now)
		current.Courier = &courier
		current.TrackingNumber = &tracking
		current.ShippedAt = &now
		return err
	})
}

func (s *Store) MarkOutForDelivery(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error) {
	return s.advance(ctx, id, shipment.ActionOutForDelivery, now, func(tx pgx.Tx, current *shipment.Shipment) error {
		_, err := tx.Exec(ctx, `UPDATE shipments SET out_for_delivery_at = $2 WHERE id = $1`, id, now)
		current.OutForDeliveryAt = &now
		return err
	})
}

func (s *Store) MarkDelivered(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error) {
	return s.advance(ctx, id, shipment.ActionDeliver, now, func(tx pgx.Tx, current *shipment.Shipment) error {
		_, err := tx.Exec(ctx, `UPDATE shipments SET delivered_at = $2 WHERE id = $1`, id, now)
		current.DeliveredAt = &now
		return err
	})
}

// advance moves a shipment one step in one transaction: lock the row, check the
// rule, apply the change, and save the matching event in the outbox.
func (s *Store) advance(ctx context.Context, id int64, action shipment.Action, now time.Time,
	apply func(tx pgx.Tx, current *shipment.Shipment) error) (shipment.Shipment, error) {

	now = now.UTC().Truncate(time.Microsecond)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return shipment.Shipment{}, err
	}
	defer tx.Rollback(ctx)

	current, err := scanShipment(tx.QueryRow(ctx, "SELECT "+shipmentColumns+" FROM shipments WHERE id = $1 FOR UPDATE", id))
	if err != nil {
		return shipment.Shipment{}, err
	}

	next, err := shipment.NextStatus(current.Status, action)
	if err != nil {
		return shipment.Shipment{}, err
	}

	if _, err := tx.Exec(ctx, `UPDATE shipments SET status = $2, updated_at = $3 WHERE id = $1`, id, string(next), now); err != nil {
		return shipment.Shipment{}, err
	}
	current.Status = next
	if err := apply(tx, &current); err != nil {
		return shipment.Shipment{}, err
	}

	if err := addToOutbox(ctx, tx, current, now); err != nil {
		return shipment.Shipment{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return shipment.Shipment{}, err
	}
	return current, nil
}

func newUniqueTrackingNumber(ctx context.Context, tx pgx.Tx) (string, error) {
	for attempt := 0; attempt < 5; attempt++ {
		tracking, err := shipment.NewTrackingNumber()
		if err != nil {
			return "", err
		}
		var taken bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM shipments WHERE tracking_number = $1)", tracking).Scan(&taken); err != nil {
			return "", err
		}
		if !taken {
			return tracking, nil
		}
	}
	return "", errors.New("could not find a free tracking number after 5 tries")
}

func addToOutbox(ctx context.Context, tx pgx.Tx, current shipment.Shipment, now time.Time) error {
	event, hasEvent, err := events.ForStatus(current, now)
	if err != nil || !hasEvent {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO outbox_events (event_id, topic, message_key, event_type, payload, created_at)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		event.EventID, event.Topic, event.Key, event.Type, string(event.Payload), event.CreatedAt)
	return err
}

// ---------- Order events ----------

// HandleOrderEvent applies one order event once. It returns false when the event
// was handled before, so the caller can log the repeat.
func (s *Store) HandleOrderEvent(ctx context.Context, envelope events.Envelope, now time.Time) (bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)

	tag, err := tx.Exec(ctx, `INSERT INTO processed_events (event_id, event_type, processed_at)
		VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING`, envelope.EventID, envelope.Type, now.UTC())
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}

	switch envelope.Type {
	case events.OrderPaid:
		err = openShipment(ctx, tx, envelope, now)
	case events.OrderCancelled:
		err = cancelShipment(ctx, tx, envelope, now)
	}
	if err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// ErrBadEvent marks an event that can never be applied, such as one with no address.
// Retrying it would never help, so the consumer logs it and moves on.
var ErrBadEvent = errors.New("event cannot be applied")

func openShipment(ctx context.Context, tx pgx.Tx, envelope events.Envelope, now time.Time) error {
	order, err := events.ParseOrderData(envelope)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrBadEvent, err)
	}
	if order.ShippingAddress == nil {
		return fmt.Errorf("%w: ORDER_PAID for order %d has no shippingAddress", ErrBadEvent, order.OrderID)
	}
	items := order.Items
	if items == nil {
		items = []shipment.Item{}
	}

	address, err := json.Marshal(order.ShippingAddress)
	if err != nil {
		return err
	}
	itemsJSON, err := json.Marshal(items)
	if err != nil {
		return err
	}

	now = now.UTC()
	_, err = tx.Exec(ctx, `INSERT INTO shipments
			(order_id, user_id, customer_name, customer_email, status, address, items, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
		ON CONFLICT (order_id) DO NOTHING`,
		int64(order.OrderID), string(order.UserID), order.CustomerName, order.CustomerEmail,
		string(shipment.ReadyToShip), address, itemsJSON, now)
	return err
}

// cancelShipment only touches a parcel still in the warehouse. Orders refuses to
// cancel anything already shipped, so a later status here is left alone.
func cancelShipment(ctx context.Context, tx pgx.Tx, envelope events.Envelope, now time.Time) error {
	order, err := events.ParseOrderData(envelope)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrBadEvent, err)
	}
	_, err = tx.Exec(ctx, `UPDATE shipments SET status = $2, cancelled_at = $3, updated_at = $3
		WHERE order_id = $1 AND status = $4`,
		int64(order.OrderID), string(shipment.Cancelled), now.UTC(), string(shipment.ReadyToShip))
	return err
}
