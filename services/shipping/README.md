# shipping

Moves a paid order from the warehouse to the customer's door. Written in Go, with PostgreSQL for storage.

1. When `ORDER_PAID` arrives on Kafka, shipping opens a shipment, `READY_TO_SHIP`, with the order's address and items.
2. Staff use the admin panel to ship it with a courier, which gives it a tracking number such as `OBX4821930576`, then mark it out for delivery, then delivered.
3. Each of those steps sends an event on `shipment-events`. The orders service reads it, updates the order and emails the customer.
4. When `ORDER_CANCELLED` arrives while the parcel is still `READY_TO_SHIP`, shipping cancels it.

The full API is in [docs/api.md](../../docs/api.md) and the events in [docs/events.md](../../docs/events.md).

## What it needs

| Thing | Version | Why |
|---|---|---|
| Go | 1.27 | Builds the service |
| PostgreSQL | 19 | Stores shipments, handled events and the outbox. Database `shipping` |
| Kafka | 4.4 | Reads `order-events`, writes `shipment-events` |

The Kafka client is franz-go, written in pure Go. The binary needs no C libraries, so it builds with `CGO_ENABLED=0` into one static file that runs on any Linux machine.

## Settings

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PORT` | no | `8006` | HTTP port |
| `DB_URL` | yes | | For example `postgres://shipping:secret@localhost:5432/shipping?sslmode=disable` |
| `KAFKA_BROKERS` | yes, to serve | | Comma-separated, for example `localhost:9092` |
| `JWT_SECRET` | yes, to serve | | Same value as the users service, 32 characters or more. Checks admin logins |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error` |

The migrate command needs only `DB_URL`. `.env.example` has a full set. The service reads real environment variables only, so export them first.

## Run it on your machine

```bash
go run ./cmd/shipping migrate   # creates or updates the tables, then exits
go run ./cmd/shipping           # serves the API and starts the Kafka consumer and relay
```

The topics `order-events` and `shipment-events` must exist first.

To build one static binary:

```bash
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o shipping ./cmd/shipping
./shipping migrate
./shipping
```

## Commands

| Command | What it does |
|---|---|
| `shipping migrate` | Applies every file in `internal/db/migrations/` that has not run yet and records it in `schema_migrations`. Two copies started at once wait for each other. Safe to run on every deploy |
| `shipping` | Serves HTTP, reads `order-events` as consumer group `shipping`, and sends waiting `shipment-events` |

## Tests

```bash
go test ./...
```

The tests need no database or Kafka. They cover the status rules, tracking numbers, the event JSON, the HTTP answers including 401, 403, 404, 405 and 409, and the outbox relay with fakes.

## Endpoints

| Path | For |
|---|---|
| `/api/shipping/admin/...` | Admin login only. List and open shipments, couriers, stats, and the ship, out for delivery and deliver actions |
| `/health/live`, `/health/ready` | Probes. Ready means PostgreSQL answers a ping |
| `/metrics` | Prometheus |

## How events leave

Shipping never sends to Kafka in the middle of a request. A staff action changes the shipment and saves its event in the `outbox_events` table in one transaction. A relay inside the service sends waiting rows every half second, in the order they were saved, and stamps each row once Kafka confirms it. If Kafka refuses a row, the relay stops there and tries again on the next run.

So staff can keep shipping while Kafka is down, and the events leave once it is back. An event can go out twice if the service stops between Kafka's confirmation and the stamp. orders skips repeats by `eventId`.

Each relay run takes a PostgreSQL advisory lock, so with two replicas only one sends. Sent rows are deleted after 7 days.

| Metric | Meaning |
|---|---|
| `shipping_outbox_pending_events` | Events saved but not sent yet. If it keeps growing, shipping cannot reach Kafka. -1 means it cannot reach PostgreSQL |
| `shipping_outbox_sent_events_total{type}` | Events sent, by type |
| `shipping_kafka_events_total{type, result}` | Order events read, by type and result: `applied`, `duplicate`, `ignored` or `invalid` |

## How order events are read

Each order event is applied once. Its `eventId` goes into `processed_events` in the same transaction as the shipment change, so a repeat is skipped. The offset is committed after that transaction. If PostgreSQL is down, the consumer retries the same event, waiting up to 30 seconds between tries, and never skips it. An event that can never work, such as an `ORDER_PAID` with no address, is logged and skipped.

## Shutting down

On SIGTERM the service stops taking requests and finishes the ones in flight, then stops the relay and the consumer and leaves the consumer group. Leaving tells Kafka to hand the partitions to another instance at once. A process killed without SIGTERM keeps its partitions until Kafka's session timeout, about 45 seconds, runs out.

## Code layout

| Folder | What is in it |
|---|---|
| `cmd/shipping` | `main.go`, the two commands and the shutdown order |
| `internal/shipment` | The shipment shape, status rules, couriers and tracking numbers |
| `internal/events` | Reading order events and building shipment events |
| `internal/store` | PostgreSQL queries, including the outbox side |
| `internal/outbox` | The relay |
| `internal/kafka` | The consumer and the producer |
| `internal/httpapi` | Routes, admin checks, health and metrics |
| `internal/auth` | Login token checks |
| `internal/db` | The pool and the migrations |
