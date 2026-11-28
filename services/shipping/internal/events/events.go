// Package events reads order-events and builds shipment-events.
// The envelope is described in docs/events.md.
package events

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	"github.com/khadirullah/octobazaar/services/shipping/internal/shipment"
)

const (
	OrderEventsTopic    = "order-events"
	ShipmentEventsTopic = "shipment-events"

	OrderPaid      = "ORDER_PAID"
	OrderCancelled = "ORDER_CANCELLED"

	ShipmentShipped        = "SHIPMENT_SHIPPED"
	ShipmentOutForDelivery = "SHIPMENT_OUT_FOR_DELIVERY"
	ShipmentDelivered      = "SHIPMENT_DELIVERED"
)

// FlexibleID reads an id sent either as a JSON number (42) or a string ("42").
// Order events send the order id as a number, while the API sends ids as strings.
type FlexibleID int64

func (id *FlexibleID) UnmarshalJSON(raw []byte) error {
	text := string(bytes.Trim(raw, `"`))
	if text == "" || text == "null" {
		*id = 0
		return nil
	}
	value, err := strconv.ParseInt(text, 10, 64)
	if err != nil {
		return fmt.Errorf("id %s is not a whole number", raw)
	}
	*id = FlexibleID(value)
	return nil
}

// FlexibleString reads a value sent either as a JSON string or a number.
type FlexibleString string

func (s *FlexibleString) UnmarshalJSON(raw []byte) error {
	if len(raw) > 0 && raw[0] == '"' {
		var text string
		if err := json.Unmarshal(raw, &text); err != nil {
			return err
		}
		*s = FlexibleString(text)
		return nil
	}
	if string(raw) == "null" {
		*s = ""
		return nil
	}
	*s = FlexibleString(raw)
	return nil
}

// Envelope is the outer shape of every message on every topic.
type Envelope struct {
	EventID    string          `json:"eventId"`
	Type       string          `json:"type"`
	OccurredAt time.Time       `json:"occurredAt"`
	OrderID    FlexibleID      `json:"orderId"`
	Data       json.RawMessage `json:"data"`
}

// OrderData is the part of an order event snapshot that shipping uses.
type OrderData struct {
	OrderID         FlexibleID        `json:"orderId"`
	UserID          FlexibleString    `json:"userId"`
	CustomerEmail   string            `json:"customerEmail"`
	CustomerName    string            `json:"customerName"`
	Status          string            `json:"status"`
	Items           []shipment.Item   `json:"items"`
	ShippingAddress *shipment.Address `json:"shippingAddress"`
}

// ParseEnvelope checks the fields every consumer relies on.
func ParseEnvelope(value []byte) (Envelope, error) {
	var envelope Envelope
	if err := json.Unmarshal(value, &envelope); err != nil {
		return Envelope{}, fmt.Errorf("message is not a JSON event: %w", err)
	}
	if envelope.EventID == "" || envelope.Type == "" {
		return Envelope{}, fmt.Errorf("event has no eventId or type")
	}
	return envelope, nil
}

func ParseOrderData(envelope Envelope) (OrderData, error) {
	var data OrderData
	if err := json.Unmarshal(envelope.Data, &data); err != nil {
		return OrderData{}, fmt.Errorf("order event data: %w", err)
	}
	if data.OrderID == 0 {
		data.OrderID = envelope.OrderID
	}
	if data.OrderID == 0 {
		return OrderData{}, fmt.Errorf("order event has no order id")
	}
	return data, nil
}

// Outgoing is one shipment event ready for the outbox.
type Outgoing struct {
	EventID   string
	Type      string
	Topic     string
	Key       string
	Payload   []byte
	CreatedAt time.Time
}

type outgoingEnvelope struct {
	EventID    string    `json:"eventId"`
	Type       string    `json:"type"`
	OccurredAt time.Time `json:"occurredAt"`
	OrderID    int64     `json:"orderId"`
	Data       any       `json:"data"`
}

type shippedData struct {
	ShipmentID     string `json:"shipmentId"`
	Courier        string `json:"courier"`
	TrackingNumber string `json:"trackingNumber"`
}

type shipmentOnlyData struct {
	ShipmentID string `json:"shipmentId"`
}

// ForStatus builds the shipment event that announces a shipment's new status.
// Statuses with no event, such as READY_TO_SHIP and CANCELLED, return false.
func ForStatus(s shipment.Shipment, now time.Time) (Outgoing, bool, error) {
	shipmentID := strconv.FormatInt(s.ID, 10)

	var eventType string
	var data any
	switch s.Status {
	case shipment.Shipped:
		eventType = ShipmentShipped
		data = shippedData{ShipmentID: shipmentID, Courier: deref(s.Courier), TrackingNumber: deref(s.TrackingNumber)}
	case shipment.OutForDelivery:
		eventType = ShipmentOutForDelivery
		data = shipmentOnlyData{ShipmentID: shipmentID}
	case shipment.Delivered:
		eventType = ShipmentDelivered
		data = shipmentOnlyData{ShipmentID: shipmentID}
	default:
		return Outgoing{}, false, nil
	}

	eventID, err := newEventID()
	if err != nil {
		return Outgoing{}, false, err
	}
	occurredAt := now.UTC().Truncate(time.Millisecond)
	payload, err := json.Marshal(outgoingEnvelope{
		EventID:    eventID,
		Type:       eventType,
		OccurredAt: occurredAt,
		OrderID:    s.OrderID,
		Data:       data,
	})
	if err != nil {
		return Outgoing{}, false, err
	}

	return Outgoing{
		EventID:   eventID,
		Type:      eventType,
		Topic:     ShipmentEventsTopic,
		Key:       strconv.FormatInt(s.OrderID, 10),
		Payload:   payload,
		CreatedAt: occurredAt,
	}, true, nil
}

// newEventID returns a random version 4 UUID.
func newEventID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

func deref(text *string) string {
	if text == nil {
		return ""
	}
	return *text
}
