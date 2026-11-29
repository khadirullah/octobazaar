# reviews

Lets customers rate a product from 1 to 5 stars with a short title and text. Written in Rust, with PostgreSQL for storage.

1. When `ORDER_DELIVERED` arrives on Kafka, reviews records which customer received which products in which order. Only those customers can review those products.
2. A customer writes one review per product from the order page in the shop. They can change it or delete it later. Every review shows "Verified purchase".
3. Anyone can read a product's reviews, with the average, the count and how many reviews gave each number of stars. The product cards in the shop get their stars from one call per page.
4. Staff can hide a review with a reason and show it again from the Reviews page of the admin panel. A hidden review leaves the product page and the average. Its author still sees it, with the reason.

The full API is in [docs/api.md](../../docs/api.md) and the events in [docs/events.md](../../docs/events.md).

## What it needs

| Thing | Version | Why |
|---|---|---|
| Rust | 1.100.0, pinned in `rust-toolchain.toml` | Builds the service |
| cmake and a C and C++ compiler | cmake 3 or newer | Builds librdkafka, the Kafka client library, from source |
| PostgreSQL | 19 | Stores deliveries, reviews and handled events. Database `reviews` |
| Kafka | 4.4 | Reads `order-events` |

The main libraries are axum for HTTP, tokio for async work, sqlx for PostgreSQL, rdkafka for Kafka and jsonwebtoken for login tokens. `Cargo.toml` pins each one to an exact version, and `Cargo.lock` pins everything under them.

## How it builds

Rust compiles every library the service uses from source, together with the service itself. That makes the first build slow, and a build with no cache repeats all of it. With two parallel jobs (`-j 2`), a clean release build took about two and a half minutes on the test machine, measured on 2026-11-29. A rebuild after a change in `src/` took about 13 seconds, because only the service itself compiled again.

Most of that first build is rdkafka. The `cmake-build` feature compiles librdkafka, a C library, from source with cmake. So the machine or image that builds the service needs `cmake`, `make` and a C and C++ compiler. The official `rust` image on Docker Hub has the compilers but not cmake. Without cmake the build stops with `failed to run custom build command for rdkafka-sys`.

`rust-toolchain.toml` names the exact Rust version. rustup, Rust's installer, reads it and downloads that version first when it is missing. Keep it equal to the Rust version of the build image, or every build downloads a toolchain.

The queries use `sqlx::query_as` and check the SQL when it runs, so building needs no database. The migrations in `migrations/` are compiled into the binary.

The release binary is about 10 MB. It links only the C library (glibc), libm and libgcc, so it runs on a slim Debian image. librdkafka and zlib are inside the binary. It does not run on Alpine, which uses a different C library called musl.

## Settings

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PORT` | no | `8007` | HTTP port |
| `DB_URL` | yes | | For example `postgres://reviews:secret@localhost:5432/reviews?sslmode=disable` |
| `KAFKA_BROKERS` | yes, to serve | | Comma-separated, for example `localhost:9092` |
| `JWT_SECRET` | yes, to serve | | Same value as the users service, 32 characters or more. Checks customer and admin logins |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error` |

The migrate command needs only `DB_URL`. `.env.example` has a full set. The service reads real environment variables only, so export them first.

`sslmode=require` in `DB_URL` turns on TLS to PostgreSQL, which managed databases such as RDS ask for.

## Run it on your machine

```bash
cargo run --release -- migrate   # creates or updates the tables, then exits
cargo run --release              # serves the API and starts the Kafka consumer
```

The topic `order-events` must exist first.

To build the binary once and run it:

```bash
cargo build --release --locked
./target/release/reviews migrate
./target/release/reviews
```

`--locked` makes the build fail when `Cargo.lock` does not match `Cargo.toml`, instead of quietly picking other versions.

## Commands

| Command | What it does |
|---|---|
| `reviews migrate` | Applies every file in `migrations/` that has not run yet and records it in `_sqlx_migrations`. sqlx takes a PostgreSQL lock first, so two copies started at once wait for each other. Safe to run on every deploy |
| `reviews` | Serves HTTP and reads `order-events` as consumer group `reviews` |

## Tests

```bash
cargo test
```

The tests need no database or Kafka. They cover the input checks, the average and star counts, reading delivery events and skipping repeats, login token checks including expiry, issuer and algorithm, the HTTP answers including 400, 401, 403, 404, 405, 409 and 413, hiding and showing a review, and the metrics.

## Endpoints

| Path | For |
|---|---|
| `/api/reviews/products/{productId}`, `/api/reviews/summary` | Anyone. One product's reviews with its summary, and the average and count for up to 60 products at once |
| `/api/reviews/me/...` | A logged-in customer. Their reviews, the products they can still review, and write, change and delete. Writing needs a verified email, like checkout |
| `/api/reviews/admin/...` | Admin login only. Every review with filters, hide and show again |
| `/health/live`, `/health/ready` | Probes. Ready means PostgreSQL answers a query within 2 seconds |
| `/metrics` | Prometheus |

| Metric | Meaning |
|---|---|
| `http_requests_total{method, route, status}` | HTTP requests |
| `http_request_duration_seconds{method, route}` | Request time |
| `reviews_kafka_events_total{type, result}` | Order events read, by type and result: `applied`, `duplicate`, `ignored` or `invalid` |
| `reviews_written_total{action}` | Reviews `created`, `edited` and `deleted` by customers |
| `reviews_moderated_total{action}` | Reviews `hidden` and `unhidden` by staff |
| `process_*` | CPU, memory and open files of the process |

Every metric carries `service="reviews"`.

## How order events are read

Only `ORDER_DELIVERED` changes anything. Every other order event counts as `ignored`.

Each delivery is applied once. Its `eventId` goes into `processed_events` in the same transaction as the purchase rows, so a repeat is skipped. The offset is committed after that transaction. If PostgreSQL is down, the consumer retries the same event, waiting up to 30 seconds between tries, and never skips it. An event that can never work, such as one with no user or no items, is logged and skipped.

A new consumer group starts at the oldest message in the topic. So when reviews starts for the first time, it reads every delivery from before it existed, as long as Kafka still keeps those messages.

The shop asks the reviews service which products a customer can review. A delivery takes a moment to arrive over Kafka, so the order page waits a few seconds before it offers "Write a review".

## Shutting down

On SIGTERM the service stops taking requests and gives the running ones up to 15 seconds to finish. Then it stops the consumer after the event in hand and leaves the consumer group. Leaving tells Kafka to hand the partitions to another copy at once. A process killed without SIGTERM keeps its partitions until Kafka's session timeout, 45 seconds by default, runs out.

## Code layout

| File | What is in it |
|---|---|
| `src/main.rs` | The two commands and the shutdown order |
| `src/config.rs` | Reading the settings |
| `src/api.rs` | Routes, login checks, health, metrics and the request log |
| `src/review.rs` | The review shape, the checks on what customers and staff send, and the hide rules |
| `src/rating.rs` | The average and the star counts |
| `src/events.rs` | Reading order events |
| `src/consumer.rs` | The Kafka consumer |
| `src/store.rs` | PostgreSQL queries, and a fake store for the tests |
| `src/auth.rs` | Login token checks |
| `src/logging.rs` | JSON log lines |
| `src/metrics.rs` | Prometheus metrics |
| `migrations/` | The tables |
