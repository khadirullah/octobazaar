// Command shipping runs the shipping service.
//
//	shipping           serve the API, read order-events and send shipment-events
//	shipping migrate   create or update the database tables, then exit
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"

	"github.com/khadirullah/octobazaar/services/shipping/internal/auth"
	"github.com/khadirullah/octobazaar/services/shipping/internal/config"
	"github.com/khadirullah/octobazaar/services/shipping/internal/db"
	"github.com/khadirullah/octobazaar/services/shipping/internal/httpapi"
	"github.com/khadirullah/octobazaar/services/shipping/internal/kafka"
	"github.com/khadirullah/octobazaar/services/shipping/internal/outbox"
	"github.com/khadirullah/octobazaar/services/shipping/internal/store"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		newLogger(slog.LevelInfo).Error("shipping stopped with an error", "error", err.Error())
		os.Exit(1)
	}
}

func run(args []string) error {
	switch {
	case len(args) == 0:
		return serve()
	case args[0] == "migrate":
		return migrate()
	default:
		return fmt.Errorf("unknown command %q, use no arguments to serve or \"migrate\"", args[0])
	}
}

func newLogger(level slog.Level) *slog.Logger {
	handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: level})
	return slog.New(handler).With("service", "shipping")
}

func migrate() error {
	cfg, err := config.LoadForMigrate()
	if err != nil {
		return err
	}
	logger := newLogger(cfg.LogLevel)

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool, logger); err != nil {
		return err
	}
	logger.Info("migrations up to date")
	return nil
}

func serve() error {
	cfg, err := config.LoadForServer()
	if err != nil {
		return err
	}
	logger := newLogger(cfg.LogLevel)

	// Kubernetes sends SIGTERM before it stops a pod.
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	shipments := store.New(pool)

	// Every metric carries service="shipping", like the other services.
	registry := prometheus.NewRegistry()
	registerer := prometheus.WrapRegistererWith(prometheus.Labels{"service": "shipping"}, registry)
	registerer.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))

	producer, err := kafka.NewProducer(cfg.KafkaBrokers)
	if err != nil {
		return fmt.Errorf("start the Kafka producer: %w", err)
	}
	defer producer.Close()

	consumer, err := kafka.New(cfg.KafkaBrokers, shipments, logger, registerer)
	if err != nil {
		return fmt.Errorf("start the Kafka consumer: %w", err)
	}

	relay := outbox.NewRelay(shipments, producer, logger, registerer)
	api := httpapi.NewServer(shipments, auth.NewVerifier(cfg.JWTSecret), logger, registerer, registry)

	server := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api,
		ReadHeaderTimeout: 5 * time.Second,
	}

	// The consumer and the relay get their own context, so they keep running
	// while the HTTP server finishes its last requests.
	workCtx, stopWork := context.WithCancel(context.Background())
	var workers sync.WaitGroup
	workers.Add(2)
	go func() {
		defer workers.Done()
		consumer.Run(workCtx)
	}()
	go func() {
		defer workers.Done()
		relay.Run(workCtx)
	}()

	serverErr := make(chan error, 1)
	go func() {
		logger.Info("shipping listening", "port", cfg.Port)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErr <- err
		}
		close(serverErr)
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutting down")
	case err := <-serverErr:
		stopWork()
		workers.Wait()
		consumer.Close()
		return fmt.Errorf("HTTP server: %w", err)
	}

	// 1. Stop taking requests and finish the ones in flight.
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		logger.Error("HTTP server did not stop cleanly", "error", err.Error())
	}

	// 2. Stop the consumer and the relay, then leave the consumer group.
	stopWork()
	workers.Wait()
	consumer.Close()
	logger.Info("shipping stopped")
	return nil
}
