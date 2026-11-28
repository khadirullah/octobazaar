package shipment

import (
	"crypto/rand"
	"fmt"
	"io"
	"math/big"
	"regexp"
)

var trackingPattern = regexp.MustCompile(`^OBX[0-9]{10}$`)

// NewTrackingNumber returns OBX followed by 10 random digits, such as OBX4821930576.
// The database has a unique index on tracking numbers, and the store retries on a clash.
func NewTrackingNumber() (string, error) {
	return newTrackingNumberFrom(rand.Reader)
}

func newTrackingNumberFrom(source io.Reader) (string, error) {
	limit := big.NewInt(10_000_000_000)
	number, err := rand.Int(source, limit)
	if err != nil {
		return "", fmt.Errorf("make a tracking number: %w", err)
	}
	return fmt.Sprintf("OBX%010d", number.Int64()), nil
}

func IsTrackingNumber(text string) bool {
	return trackingPattern.MatchString(text)
}
