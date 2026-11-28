// Package shipment holds the shipment shape, its status rules and tracking numbers.
// Nothing here touches the database or Kafka, so it is easy to test.
package shipment

import (
	"errors"
	"time"
)

type Status string

const (
	ReadyToShip    Status = "READY_TO_SHIP"
	Shipped        Status = "SHIPPED"
	OutForDelivery Status = "OUT_FOR_DELIVERY"
	Delivered      Status = "DELIVERED"
	Cancelled      Status = "CANCELLED"
)

var AllStatuses = []Status{ReadyToShip, Shipped, OutForDelivery, Delivered, Cancelled}

func ParseStatus(text string) (Status, bool) {
	for _, status := range AllStatuses {
		if string(status) == text {
			return status, true
		}
	}
	return "", false
}

// Couriers are made up. The admin picks one when a parcel leaves the warehouse.
var Couriers = []string{"Octo Express", "Bharat Parcel", "SwiftKart Logistics"}

func IsCourier(name string) bool {
	for _, courier := range Couriers {
		if courier == name {
			return true
		}
	}
	return false
}

type Address struct {
	FullName string `json:"fullName"`
	Phone    string `json:"phone"`
	Line1    string `json:"line1"`
	Line2    string `json:"line2"`
	City     string `json:"city"`
	State    string `json:"state"`
	Pincode  string `json:"pincode"`
}

type Item struct {
	ProductID string `json:"productId"`
	Name      string `json:"name"`
	Quantity  int    `json:"quantity"`
}

// Shipment is also the API shape. The ",string" option sends the numeric ids
// as JSON strings, which is the rule for every id in the API.
type Shipment struct {
	ID               int64      `json:"id,string"`
	OrderID          int64      `json:"orderId,string"`
	UserID           string     `json:"userId"`
	CustomerName     string     `json:"customerName"`
	CustomerEmail    string     `json:"customerEmail"`
	Status           Status     `json:"status"`
	Courier          *string    `json:"courier"`
	TrackingNumber   *string    `json:"trackingNumber"`
	Address          Address    `json:"address"`
	Items            []Item     `json:"items"`
	CreatedAt        time.Time  `json:"createdAt"`
	ShippedAt        *time.Time `json:"shippedAt"`
	OutForDeliveryAt *time.Time `json:"outForDeliveryAt"`
	DeliveredAt      *time.Time `json:"deliveredAt"`
	CancelledAt      *time.Time `json:"cancelledAt"`
}

// ErrNotFound means no shipment has the id asked for.
var ErrNotFound = errors.New("shipment not found")
