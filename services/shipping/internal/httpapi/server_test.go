package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/khadirullah/octobazaar/services/shipping/internal/auth"
	"github.com/khadirullah/octobazaar/services/shipping/internal/shipment"
	"github.com/khadirullah/octobazaar/services/shipping/internal/store"
)

const secret = "test-secret-that-is-at-least-32-characters"

type fakeStore struct {
	shipment shipment.Shipment
}

func (f *fakeStore) Ping(ctx context.Context) error { return nil }

func (f *fakeStore) Get(ctx context.Context, id int64) (shipment.Shipment, error) {
	if id != f.shipment.ID {
		return shipment.Shipment{}, shipment.ErrNotFound
	}
	return f.shipment, nil
}

func (f *fakeStore) List(ctx context.Context, status *shipment.Status, page, pageSize int) ([]shipment.Shipment, int, error) {
	return []shipment.Shipment{f.shipment}, 1, nil
}

func (f *fakeStore) Stats(ctx context.Context, startOfToday time.Time) (store.Stats, error) {
	return store.Stats{ReadyToShip: 1}, nil
}

func (f *fakeStore) advance(id int64, action shipment.Action) (shipment.Shipment, error) {
	if id != f.shipment.ID {
		return shipment.Shipment{}, shipment.ErrNotFound
	}
	next, err := shipment.NextStatus(f.shipment.Status, action)
	if err != nil {
		return shipment.Shipment{}, err
	}
	f.shipment.Status = next
	return f.shipment, nil
}

func (f *fakeStore) Ship(ctx context.Context, id int64, courier string, now time.Time) (shipment.Shipment, error) {
	return f.advance(id, shipment.ActionShip)
}

func (f *fakeStore) MarkOutForDelivery(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error) {
	return f.advance(id, shipment.ActionOutForDelivery)
}

func (f *fakeStore) MarkDelivered(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error) {
	return f.advance(id, shipment.ActionDeliver)
}

func newTestServer(status shipment.Status) *Server {
	registry := prometheus.NewRegistry()
	st := &fakeStore{shipment: shipment.Shipment{ID: 17, OrderID: 42, Status: status, Items: []shipment.Item{}}}
	return NewServer(st, auth.NewVerifier(secret), slog.New(slog.NewTextHandler(io.Discard, nil)), registry, registry)
}

func token(t *testing.T, role string) string {
	t.Helper()
	claims := jwt.MapClaims{
		"sub": "1", "email": "admin@example.com", "name": "Admin", "role": role,
		"iss": "octobazaar-users", "iat": time.Now().Unix(), "exp": time.Now().Add(time.Hour).Unix(),
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func call(t *testing.T, server *Server, method, path, body, bearer string) (int, map[string]any) {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if bearer != "" {
		request.Header.Set("Authorization", "Bearer "+bearer)
	}
	response := httptest.NewRecorder()
	server.ServeHTTP(response, request)

	if got := response.Header().Get("Content-Type"); got != "application/json" {
		t.Fatalf("%s %s answered with Content-Type %q", method, path, got)
	}
	var decoded map[string]any
	json.Unmarshal(response.Body.Bytes(), &decoded)
	return response.Code, decoded
}

func TestUnknownPathIsAJSON404(t *testing.T) {
	status, body := call(t, newTestServer(shipment.ReadyToShip), "GET", "/nope", "", "")
	if status != 404 || body["error"] != "Not found" {
		t.Fatalf("got %d %v", status, body)
	}
}

func TestWrongMethodIsAJSON405(t *testing.T) {
	status, body := call(t, newTestServer(shipment.ReadyToShip), "DELETE", "/api/shipping/admin/couriers", "", token(t, "admin"))
	if status != 405 || body["error"] != "Method not allowed" {
		t.Fatalf("got %d %v", status, body)
	}
}

func TestAdminRoutesNeedAnAdminLogin(t *testing.T) {
	server := newTestServer(shipment.ReadyToShip)

	if status, body := call(t, server, "GET", "/api/shipping/admin/couriers", "", ""); status != 401 || body["error"] != "Log in first" {
		t.Fatalf("no token gave %d %v", status, body)
	}
	if status, body := call(t, server, "GET", "/api/shipping/admin/couriers", "", "not-a-token"); status != 401 || body["error"] != loginNotValid {
		t.Fatalf("bad token gave %d %v", status, body)
	}
	if status, body := call(t, server, "GET", "/api/shipping/admin/couriers", "", token(t, "customer")); status != 403 || body["error"] != "Admins only" {
		t.Fatalf("customer gave %d %v", status, body)
	}
}

const loginNotValid = "Your login has expired or is not valid, log in again"

func adminToken(t *testing.T, method jwt.SigningMethod, key any, expires time.Time) string {
	t.Helper()
	claims := jwt.MapClaims{
		"sub": "1", "role": "admin", "iss": "octobazaar-users",
		"iat": time.Now().Add(-time.Hour).Unix(), "exp": expires.Unix(),
	}
	signed, err := jwt.NewWithClaims(method, claims).SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func TestARefusedTokenAsksToLogInAgain(t *testing.T) {
	server := newTestServer(shipment.ReadyToShip)
	inAnHour := time.Now().Add(time.Hour)
	refused := map[string]string{
		"another secret": adminToken(t, jwt.SigningMethodHS256, []byte("another-secret-that-is-also-32-characters"), inAnHour),
		"expired":        adminToken(t, jwt.SigningMethodHS256, []byte(secret), time.Now().Add(-time.Minute)),
		"alg none":       adminToken(t, jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, inAnHour),
	}

	for name, bearer := range refused {
		status, body := call(t, server, "GET", "/api/shipping/admin/couriers", "", bearer)
		if status != 401 || body["error"] != loginNotValid {
			t.Errorf("%s token gave %d %v", name, status, body)
		}
	}
}

func TestABearerHeaderWithOnlySpacesCountsAsNoToken(t *testing.T) {
	server := newTestServer(shipment.ReadyToShip)
	for _, header := range []string{"Bearer ", "Bearer    "} {
		request := httptest.NewRequest("GET", "/api/shipping/admin/couriers", nil)
		request.Header.Set("Authorization", header)
		response := httptest.NewRecorder()
		server.ServeHTTP(response, request)

		var body map[string]any
		json.Unmarshal(response.Body.Bytes(), &body)
		if response.Code != 401 || body["error"] != "Log in first" {
			t.Errorf("%q gave %d %v", header, response.Code, body)
		}
	}
}

func TestShipNeedsAKnownCourier(t *testing.T) {
	status, body := call(t, newTestServer(shipment.ReadyToShip), "POST", "/api/shipping/admin/shipments/17/ship",
		`{"courier": "Unknown Couriers"}`, token(t, "admin"))
	if status != 400 || !strings.Contains(body["error"].(string), "Octo Express") {
		t.Fatalf("got %d %v", status, body)
	}
}

func TestShipThenSkipAStepGetsA409(t *testing.T) {
	server := newTestServer(shipment.ReadyToShip)
	admin := token(t, "admin")

	status, body := call(t, server, "POST", "/api/shipping/admin/shipments/17/ship", `{"courier": "Octo Express"}`, admin)
	if status != 200 || body["status"] != "SHIPPED" || body["id"] != "17" {
		t.Fatalf("ship gave %d %v", status, body)
	}

	status, body = call(t, server, "POST", "/api/shipping/admin/shipments/17/deliver", "", admin)
	if status != 409 || body["error"] != "Only parcels out for delivery can be marked delivered" {
		t.Fatalf("deliver before out for delivery gave %d %v", status, body)
	}
}

func TestUnknownShipmentIsA404(t *testing.T) {
	admin := token(t, "admin")
	for _, path := range []string{"/api/shipping/admin/shipments/99", "/api/shipping/admin/shipments/abc"} {
		status, body := call(t, newTestServer(shipment.ReadyToShip), "GET", path, "", admin)
		if status != 404 || body["error"] != "Shipment not found" {
			t.Fatalf("%s gave %d %v", path, status, body)
		}
	}
}

func TestListRejectsAnUnknownStatus(t *testing.T) {
	status, _ := call(t, newTestServer(shipment.ReadyToShip), "GET", "/api/shipping/admin/shipments?status=LOST", "", token(t, "admin"))
	if status != 400 {
		t.Fatalf("got %d", status)
	}
}

func TestListReturnsAPage(t *testing.T) {
	status, body := call(t, newTestServer(shipment.ReadyToShip), "GET", "/api/shipping/admin/shipments?pageSize=500", "", token(t, "admin"))
	if status != 200 || body["total"] != float64(1) || body["pageSize"] != float64(100) || body["totalPages"] != float64(1) {
		t.Fatalf("got %d %v", status, body)
	}
}

func TestHealthChecks(t *testing.T) {
	server := newTestServer(shipment.ReadyToShip)
	if status, body := call(t, server, "GET", "/health/live", "", ""); status != 200 || body["status"] != "ok" {
		t.Fatalf("live gave %d %v", status, body)
	}
	if status, body := call(t, server, "GET", "/health/ready", "", ""); status != 200 || body["postgres"] != "ok" {
		t.Fatalf("ready gave %d %v", status, body)
	}
}
