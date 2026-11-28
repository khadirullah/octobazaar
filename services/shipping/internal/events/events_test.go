package events

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/khadirullah/octobazaar/services/shipping/internal/shipment"
)

const paidEvent = `{
  "eventId": "6f1c0c8e-3b0a-4a39-9b55-6d2f0f6a0c11",
  "type": "ORDER_PAID",
  "occurredAt": "2026-11-28T10:15:00Z",
  "orderId": 42,
  "data": {
    "orderId": 42, "userId": "7", "customerEmail": "demo.customer@example.com", "customerName": "Demo Customer",
    "status": "PAID",
    "items": [{"productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900}],
    "shippingAddress": {"fullName": "Demo Customer", "phone": "9000000000", "line1": "123 Demo Street", "line2": "",
                        "city": "Demo City", "state": "Karnataka", "pincode": "123456"}
  }
}`

func TestReadsAnOrderPaidEvent(t *testing.T) {
	envelope, err := ParseEnvelope([]byte(paidEvent))
	if err != nil {
		t.Fatal(err)
	}
	order, err := ParseOrderData(envelope)
	if err != nil {
		t.Fatal(err)
	}
	if envelope.Type != OrderPaid || order.OrderID != 42 || order.UserID != "7" {
		t.Fatalf("read %+v", order)
	}
	if order.ShippingAddress == nil || order.ShippingAddress.Pincode != "123456" {
		t.Fatalf("address not read: %+v", order.ShippingAddress)
	}
	if len(order.Items) != 1 || order.Items[0].Quantity != 1 {
		t.Fatalf("items not read: %+v", order.Items)
	}
}

func TestOrderIdAndUserIdMayBeNumbersOrStrings(t *testing.T) {
	envelope, err := ParseEnvelope([]byte(`{"eventId":"e1","type":"ORDER_CANCELLED","orderId":"42","data":{"userId":7}}`))
	if err != nil {
		t.Fatal(err)
	}
	order, err := ParseOrderData(envelope)
	if err != nil {
		t.Fatal(err)
	}
	if order.OrderID != 42 || order.UserID != "7" {
		t.Fatalf("got order %d user %q", order.OrderID, order.UserID)
	}
}

func TestRejectsMessagesThatAreNotEvents(t *testing.T) {
	for _, bad := range []string{`not json`, `{"type":"ORDER_PAID"}`, `{"eventId":"e1"}`} {
		if _, err := ParseEnvelope([]byte(bad)); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}

func TestShippedEventShape(t *testing.T) {
	courier, tracking := "Octo Express", "OBX4821930576"
	s := shipment.Shipment{ID: 17, OrderID: 42, Status: shipment.Shipped, Courier: &courier, TrackingNumber: &tracking}

	event, ok, err := ForStatus(s, time.Date(2026, 11, 28, 10, 15, 0, 0, time.UTC))
	if err != nil || !ok {
		t.Fatalf("no event: %v", err)
	}
	if event.Topic != "shipment-events" || event.Key != "42" || event.Type != "SHIPMENT_SHIPPED" {
		t.Fatalf("wrong routing: %+v", event)
	}

	var decoded map[string]any
	if err := json.Unmarshal(event.Payload, &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded["type"] != "SHIPMENT_SHIPPED" || decoded["orderId"] != float64(42) || decoded["eventId"] != event.EventID {
		t.Fatalf("wrong envelope: %v", decoded)
	}
	if decoded["occurredAt"] != "2026-11-28T10:15:00Z" {
		t.Fatalf("wrong time: %v", decoded["occurredAt"])
	}
	data := decoded["data"].(map[string]any)
	if data["shipmentId"] != "17" || data["courier"] != "Octo Express" || data["trackingNumber"] != "OBX4821930576" {
		t.Fatalf("wrong data: %v", data)
	}
}

func TestOutForDeliveryAndDeliveredEventsCarryTheShipmentId(t *testing.T) {
	for status, wantType := range map[shipment.Status]string{
		shipment.OutForDelivery: "SHIPMENT_OUT_FOR_DELIVERY",
		shipment.Delivered:      "SHIPMENT_DELIVERED",
	} {
		event, ok, err := ForStatus(shipment.Shipment{ID: 5, OrderID: 9, Status: status}, time.Now())
		if err != nil || !ok || event.Type != wantType {
			t.Fatalf("%s gave %+v, %v", status, event, err)
		}
		var decoded struct {
			Data map[string]any `json:"data"`
		}
		json.Unmarshal(event.Payload, &decoded)
		if decoded.Data["shipmentId"] != "5" || len(decoded.Data) != 1 {
			t.Fatalf("%s data is %v", status, decoded.Data)
		}
	}
}

func TestStatusesWithoutAnEvent(t *testing.T) {
	for _, status := range []shipment.Status{shipment.ReadyToShip, shipment.Cancelled} {
		if _, ok, _ := ForStatus(shipment.Shipment{Status: status}, time.Now()); ok {
			t.Errorf("%s should not produce an event", status)
		}
	}
}

func TestEventIdsAreVersion4UUIDs(t *testing.T) {
	id, err := newEventID()
	if err != nil {
		t.Fatal(err)
	}
	if len(id) != 36 || id[14] != '4' {
		t.Fatalf("%q is not a version 4 UUID", id)
	}
}
