package shipment

// Action is something staff or an order event can do to a shipment.
type Action string

const (
	ActionShip           Action = "ship"
	ActionOutForDelivery Action = "out-for-delivery"
	ActionDeliver        Action = "deliver"
	ActionCancel         Action = "cancel"
)

// StateError says an action is not allowed from the shipment's current status.
// The API turns it into a 409 with Message as the error text.
type StateError struct {
	Message string
}

func (e *StateError) Error() string {
	return e.Message
}

type rule struct {
	from    Status
	to      Status
	refusal string
}

// Each action moves a parcel one step forward, and only from one status.
var rules = map[Action]rule{
	ActionShip:           {from: ReadyToShip, to: Shipped, refusal: "Only parcels ready to ship can be shipped"},
	ActionOutForDelivery: {from: Shipped, to: OutForDelivery, refusal: "Only shipped parcels can go out for delivery"},
	ActionDeliver:        {from: OutForDelivery, to: Delivered, refusal: "Only parcels out for delivery can be marked delivered"},
	ActionCancel:         {from: ReadyToShip, to: Cancelled, refusal: "Only parcels not yet shipped can be cancelled"},
}

// NextStatus returns the status the action leads to, or a StateError when the
// action is not allowed from the current status.
func NextStatus(current Status, action Action) (Status, error) {
	r, known := rules[action]
	if !known {
		return "", &StateError{Message: "Unknown action " + string(action)}
	}
	if current != r.from {
		return "", &StateError{Message: r.refusal}
	}
	return r.to, nil
}
