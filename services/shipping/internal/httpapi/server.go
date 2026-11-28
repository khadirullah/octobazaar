// Package httpapi serves the shipping API, the health checks and the metrics.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/khadirullah/octobazaar/services/shipping/internal/auth"
	"github.com/khadirullah/octobazaar/services/shipping/internal/shipment"
	"github.com/khadirullah/octobazaar/services/shipping/internal/store"
)

// Store is what the handlers need from the database. Tests pass a fake.
type Store interface {
	Ping(ctx context.Context) error
	Get(ctx context.Context, id int64) (shipment.Shipment, error)
	List(ctx context.Context, status *shipment.Status, page, pageSize int) ([]shipment.Shipment, int, error)
	Stats(ctx context.Context, startOfToday time.Time) (store.Stats, error)
	Ship(ctx context.Context, id int64, courier string, now time.Time) (shipment.Shipment, error)
	MarkOutForDelivery(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error)
	MarkDelivered(ctx context.Context, id int64, now time.Time) (shipment.Shipment, error)
}

// India has no daylight saving, so a fixed offset is exact and needs no time zone files.
var india = time.FixedZone("IST", 5*60*60+30*60)

type Server struct {
	store    Store
	verifier *auth.Verifier
	logger   *slog.Logger
	gatherer prometheus.Gatherer
	mux      *http.ServeMux
	requests *prometheus.CounterVec
	duration *prometheus.HistogramVec
	now      func() time.Time
}

func NewServer(st Store, verifier *auth.Verifier, logger *slog.Logger, registerer prometheus.Registerer, gatherer prometheus.Gatherer) *Server {
	s := &Server{
		store:    st,
		verifier: verifier,
		logger:   logger,
		gatherer: gatherer,
		mux:      http.NewServeMux(),
		now:      time.Now,
		requests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "http_requests_total",
			Help: "HTTP requests handled, by method, route and status code",
		}, []string{"method", "route", "status"}),
		duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "http_request_duration_seconds",
			Help:    "Time spent handling HTTP requests",
			Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5},
		}, []string{"method", "route"}),
	}
	registerer.MustRegister(s.requests, s.duration)

	s.mux.HandleFunc("GET /health/live", s.live)
	s.mux.HandleFunc("GET /health/ready", s.ready)
	s.mux.Handle("GET /metrics", promhttp.HandlerFor(gatherer, promhttp.HandlerOpts{}))

	s.mux.HandleFunc("GET /api/shipping/admin/shipments", s.adminOnly(s.listShipments))
	s.mux.HandleFunc("GET /api/shipping/admin/shipments/{id}", s.adminOnly(s.getShipment))
	s.mux.HandleFunc("GET /api/shipping/admin/couriers", s.adminOnly(s.listCouriers))
	s.mux.HandleFunc("GET /api/shipping/admin/stats", s.adminOnly(s.stats))
	s.mux.HandleFunc("POST /api/shipping/admin/shipments/{id}/ship", s.adminOnly(s.ship))
	s.mux.HandleFunc("POST /api/shipping/admin/shipments/{id}/out-for-delivery", s.adminOnly(s.outForDelivery))
	s.mux.HandleFunc("POST /api/shipping/admin/shipments/{id}/deliver", s.adminOnly(s.deliver))
	return s
}

// ServeHTTP routes the request, records metrics and a log line, and turns the
// router's own plain-text 404 and 405 answers into the JSON error shape.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	started := time.Now()
	handler, pattern := s.mux.Handler(r)
	recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

	if pattern == "" {
		s.routeMiss(recorder, r, handler)
		pattern = "unmatched"
	} else {
		s.mux.ServeHTTP(recorder, r)
	}

	route := pattern
	if _, path, found := strings.Cut(pattern, " "); found {
		route = path
	}
	s.requests.WithLabelValues(r.Method, route, strconv.Itoa(recorder.status)).Inc()
	s.duration.WithLabelValues(r.Method, route).Observe(time.Since(started).Seconds())
	if !strings.HasPrefix(r.URL.Path, "/health") && r.URL.Path != "/metrics" {
		s.logger.Info("request", "method", r.Method, "path", r.URL.Path, "status", recorder.status,
			"durationMs", time.Since(started).Milliseconds())
	}
}

// routeMiss asks the router what it would have answered, then answers in JSON.
func (s *Server) routeMiss(w http.ResponseWriter, r *http.Request, routerHandler http.Handler) {
	probe := &headerProbe{header: http.Header{}}
	routerHandler.ServeHTTP(probe, r)

	if probe.status == http.StatusMethodNotAllowed {
		w.Header().Set("Allow", probe.header.Get("Allow"))
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	writeError(w, http.StatusNotFound, "Not found")
}

// ---------- Health ----------

func (s *Server) live(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.Ping(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "not ready", "postgres": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "postgres": "ok"})
}

// ---------- Admin ----------

func (s *Server) adminOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.verifier.UserFrom(r)
		if errors.Is(err, auth.ErrNoToken) {
			writeError(w, http.StatusUnauthorized, "Log in first")
			return
		}
		if err != nil {
			writeError(w, http.StatusUnauthorized, "Your login has expired or is not valid, log in again")
			return
		}
		if user.Role != "admin" {
			writeError(w, http.StatusForbidden, "Admins only")
			return
		}
		next(w, r)
	}
}

type page struct {
	Items      []shipment.Shipment `json:"items"`
	Page       int                 `json:"page"`
	PageSize   int                 `json:"pageSize"`
	Total      int                 `json:"total"`
	TotalPages int                 `json:"totalPages"`
}

func (s *Server) listShipments(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()

	var status *shipment.Status
	if text := query.Get("status"); text != "" {
		parsed, ok := shipment.ParseStatus(text)
		if !ok {
			writeError(w, http.StatusBadRequest, "status must be one of READY_TO_SHIP, SHIPPED, OUT_FOR_DELIVERY, DELIVERED, CANCELLED")
			return
		}
		status = &parsed
	}

	pageNumber := clamp(atoiOr(query.Get("page"), 1), 1, 100_000)
	pageSize := clamp(atoiOr(query.Get("pageSize"), 20), 1, 100)

	items, total, err := s.store.List(r.Context(), status, pageNumber, pageSize)
	if err != nil {
		s.serverError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, page{
		Items:      items,
		Page:       pageNumber,
		PageSize:   pageSize,
		Total:      total,
		TotalPages: (total + pageSize - 1) / pageSize,
	})
}

func (s *Server) getShipment(w http.ResponseWriter, r *http.Request) {
	id, ok := shipmentID(w, r)
	if !ok {
		return
	}
	found, err := s.store.Get(r.Context(), id)
	s.answer(w, r, found, err)
}

func (s *Server) listCouriers(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, shipment.Couriers)
}

func (s *Server) stats(w http.ResponseWriter, r *http.Request) {
	now := s.now().In(india)
	startOfToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, india)
	stats, err := s.store.Stats(r.Context(), startOfToday)
	if err != nil {
		s.serverError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) ship(w http.ResponseWriter, r *http.Request) {
	id, ok := shipmentID(w, r)
	if !ok {
		return
	}
	var body struct {
		Courier string `json:"courier"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 10_000)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "Body must be JSON like {\"courier\": \"Octo Express\"}")
		return
	}
	if !shipment.IsCourier(body.Courier) {
		writeError(w, http.StatusBadRequest, "courier must be one of "+strings.Join(shipment.Couriers, ", "))
		return
	}
	shipped, err := s.store.Ship(r.Context(), id, body.Courier, s.now())
	if err == nil {
		s.logger.Info("parcel shipped", "shipmentId", id, "orderId", shipped.OrderID, "courier", body.Courier)
	}
	s.answer(w, r, shipped, err)
}

func (s *Server) outForDelivery(w http.ResponseWriter, r *http.Request) {
	id, ok := shipmentID(w, r)
	if !ok {
		return
	}
	updated, err := s.store.MarkOutForDelivery(r.Context(), id, s.now())
	s.answer(w, r, updated, err)
}

func (s *Server) deliver(w http.ResponseWriter, r *http.Request) {
	id, ok := shipmentID(w, r)
	if !ok {
		return
	}
	updated, err := s.store.MarkDelivered(r.Context(), id, s.now())
	s.answer(w, r, updated, err)
}

// answer turns a store result into the right status code.
func (s *Server) answer(w http.ResponseWriter, r *http.Request, result shipment.Shipment, err error) {
	var stateErr *shipment.StateError
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, result)
	case errors.Is(err, shipment.ErrNotFound):
		writeError(w, http.StatusNotFound, "Shipment not found")
	case errors.As(err, &stateErr):
		writeError(w, http.StatusConflict, stateErr.Message)
	default:
		s.serverError(w, r, err)
	}
}

func (s *Server) serverError(w http.ResponseWriter, r *http.Request, err error) {
	s.logger.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err.Error())
	writeError(w, http.StatusInternalServerError, "Something went wrong")
}

// ---------- Helpers ----------

func shipmentID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "Shipment not found")
		return 0, false
	}
	return id, true
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func atoiOr(text string, fallback int) int {
	value, err := strconv.Atoi(text)
	if err != nil {
		return fallback
	}
	return value
}

func clamp(value, low, high int) int {
	return max(low, min(value, high))
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

// headerProbe catches the router's answer without sending it.
type headerProbe struct {
	header http.Header
	status int
}

func (p *headerProbe) Header() http.Header         { return p.header }
func (p *headerProbe) Write(b []byte) (int, error) { return len(b), nil }
func (p *headerProbe) WriteHeader(status int)      { p.status = status }
