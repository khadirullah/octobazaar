// Package config reads every setting from environment variables, so the same
// binary runs on a laptop and in a cluster without changes.
package config

import (
	"fmt"
	"log/slog"
	"os"
	"strings"
)

type Config struct {
	Port         string
	DatabaseURL  string
	KafkaBrokers []string
	JWTSecret    string
	LogLevel     slog.Level
}

// LoadForMigrate reads only what the migrate command needs.
func LoadForMigrate() (Config, error) {
	databaseURL := os.Getenv("DB_URL")
	if databaseURL == "" {
		return Config{}, fmt.Errorf("missing environment variable DB_URL")
	}
	return Config{DatabaseURL: databaseURL, LogLevel: logLevel()}, nil
}

// LoadForServer reads everything the HTTP server, the Kafka consumer and the relay need.
func LoadForServer() (Config, error) {
	cfg, err := LoadForMigrate()
	if err != nil {
		return Config{}, err
	}

	cfg.Port = os.Getenv("PORT")
	if cfg.Port == "" {
		cfg.Port = "8006"
	}

	brokers := os.Getenv("KAFKA_BROKERS")
	if brokers == "" {
		return Config{}, fmt.Errorf("missing environment variable KAFKA_BROKERS")
	}
	for _, broker := range strings.Split(brokers, ",") {
		if broker = strings.TrimSpace(broker); broker != "" {
			cfg.KafkaBrokers = append(cfg.KafkaBrokers, broker)
		}
	}

	cfg.JWTSecret = os.Getenv("JWT_SECRET")
	if len(cfg.JWTSecret) < 32 {
		return Config{}, fmt.Errorf("JWT_SECRET must be at least 32 characters, the same value the users service uses")
	}

	return cfg, nil
}

func logLevel() slog.Level {
	switch strings.ToLower(os.Getenv("LOG_LEVEL")) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
