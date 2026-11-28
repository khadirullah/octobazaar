package shipment

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestEachActionMovesOneStepFromOneStatus(t *testing.T) {
	cases := []struct {
		from   Status
		action Action
		want   Status
	}{
		{ReadyToShip, ActionShip, Shipped},
		{Shipped, ActionOutForDelivery, OutForDelivery},
		{OutForDelivery, ActionDeliver, Delivered},
		{ReadyToShip, ActionCancel, Cancelled},
	}
	for _, c := range cases {
		got, err := NextStatus(c.from, c.action)
		if err != nil || got != c.want {
			t.Errorf("%s from %s gave %s, %v; want %s", c.action, c.from, got, err, c.want)
		}
	}
}

func TestWrongStatusIsRefusedWithAPlainMessage(t *testing.T) {
	cases := []struct {
		from    Status
		action  Action
		message string
	}{
		{Shipped, ActionShip, "Only parcels ready to ship can be shipped"},
		{ReadyToShip, ActionOutForDelivery, "Only shipped parcels can go out for delivery"},
		{Shipped, ActionDeliver, "Only parcels out for delivery can be marked delivered"},
		{Shipped, ActionCancel, "Only parcels not yet shipped can be cancelled"},
		{Delivered, ActionCancel, "Only parcels not yet shipped can be cancelled"},
		{Cancelled, ActionShip, "Only parcels ready to ship can be shipped"},
	}
	for _, c := range cases {
		_, err := NextStatus(c.from, c.action)
		var stateErr *StateError
		if !errors.As(err, &stateErr) || stateErr.Message != c.message {
			t.Errorf("%s from %s gave %v, want %q", c.action, c.from, err, c.message)
		}
	}
}

func TestTrackingNumbersLookRightAndDiffer(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		number, err := NewTrackingNumber()
		if err != nil {
			t.Fatal(err)
		}
		if !IsTrackingNumber(number) {
			t.Fatalf("%q is not OBX and 10 digits", number)
		}
		seen[number] = true
	}
	if len(seen) < 199 {
		t.Fatalf("only %d different numbers in 200", len(seen))
	}
}

func TestTrackingNumberKeepsLeadingZeros(t *testing.T) {
	// A source of zero bytes makes the random number 0.
	number, err := newTrackingNumberFrom(bytes.NewReader(make([]byte, 64)))
	if err != nil {
		t.Fatal(err)
	}
	if number != "OBX0000000000" {
		t.Fatalf("got %q", number)
	}
}

func TestCouriers(t *testing.T) {
	if !IsCourier("Octo Express") || IsCourier("octo express") || IsCourier("") {
		t.Fatal("courier check is wrong")
	}
}

func TestShipmentJSONSendsIdsAsStringsAndNullsForUnknownFields(t *testing.T) {
	encoded, err := json.Marshal(Shipment{ID: 17, OrderID: 42, UserID: "7", Status: ReadyToShip, Items: []Item{}})
	if err != nil {
		t.Fatal(err)
	}
	text := string(encoded)
	for _, want := range []string{`"id":"17"`, `"orderId":"42"`, `"courier":null`, `"trackingNumber":null`, `"shippedAt":null`, `"items":[]`} {
		if !strings.Contains(text, want) {
			t.Errorf("JSON %s is missing %s", text, want)
		}
	}
}
