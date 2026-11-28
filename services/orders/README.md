# orders

Turns a cart into an order and tracks it from payment to delivery, cancel and return. Written in Java 25 with Spring Boot 4, and stores orders in PostgreSQL.

Orders is the service that ties the others together. At checkout it calls users, cart and catalog over HTTP. After that, it talks to payments and shipping only through Kafka. Shipping owns shipped, out for delivery and delivered, and orders records what shipping reports.

The routes and the order shape are in [docs/api.md](../../docs/api.md#orders-java-spring-boot-postgresql). The events are in [docs/events.md](../../docs/events.md).

## What it needs

| Needs | Why |
|---|---|
| Java 25 | Runs the service. The Maven wrapper downloads Maven itself |
| PostgreSQL 19, with an empty database | Stores orders |
| Kafka, with the topics `order-events`, `payment-events` and `shipment-events` | Sends order events, reads payment results and parcel updates |
| The users service | Reads the shipping address at checkout |
| The cart service | Reads and empties the cart at checkout, and puts the items back when a card is declined |
| The catalog service | Reserves stock at checkout and gives it back when saving the order fails |

## Environment variables

| Variable | Required | Default | Example |
|---|---|---|---|
| `PORT` | no | `8003` | `8003` |
| `DB_URL` | yes | | `jdbc:postgresql://localhost:5432/orders` |
| `DB_USER` | yes | | `orders` |
| `DB_PASSWORD` | yes | | |
| `KAFKA_BROKERS` | yes | | `localhost:9092` |
| `JWT_SECRET` | yes | | 32 or more characters, the same value users uses |
| `INTERNAL_TOKEN` | yes | | the same value users, catalog and cart use |
| `CATALOG_URL` | yes | | `http://localhost:3001` |
| `USERS_URL` | yes | | `http://localhost:8001` |
| `CART_URL` | yes | | `http://localhost:8002` |
| `LOG_LEVEL` | no | `info` | `debug` |
| `DEMO_TOOLS_ENABLED` | no | `false` | `true` only in a test environment. Turns on the return deadline test tool |

[.env.example](.env.example) has every variable with a dummy value.

The database user needs to create tables in its database the first time, because Flyway creates them.

## Database

Flyway runs the files in `src/main/resources/db/migration` when the app starts, in version order, and records what it ran in the `flyway_schema_history` table. To change the schema, add a new file such as `V5__add_gift_note.sql`. Never edit a file that has already run.

| Table | Holds |
|---|---|
| `orders` | One row per order, with prices, status, reasons, shipping address, courier, tracking number, every status time and the last day to return |
| `order_items` | The lines of each order, with the name and price at the time of purchase |
| `return_requests` | Every return request on an order, with its reason and the admin's decision. At most one waits for a decision at a time |
| `processed_events` | The id of every Kafka event already handled, so a repeat delivery is skipped |
| `outbox_events` | Every order event, saved with the change that caused it, until the relay sends it to Kafka. Sent rows are deleted after 7 days |
| `shop_settings` | One row of settings an admin can change, today only `return_window_days`, 7 by default |

Hibernate only checks that the tables match the code (`ddl-auto: validate`). It never changes them.

## How checkout works

1. Read the shipping address from users.
2. Read the cart from cart, passing on the shopper's own login token.
3. Reserve the stock in catalog. The names and prices catalog returns are the ones charged.
4. Save the order as `PENDING_PAYMENT` together with its `ORDER_CREATED` event in the outbox table, in one transaction. If the save fails, give the stock back.
5. Empty the cart.

Payments then charges the card and answers on `payment-events`. Orders marks the order `PAID` or `PAYMENT_FAILED` and records the next event. On `PAYMENT_FAILED` it also puts the items back in the cart, after the change is saved, so a declined card does not cost the shopper their cart. If cart cannot be reached, that is logged and the shopper adds the items again.

## Shipping and the return window

When an order is paid, the shipping service opens a shipment. As staff move the parcel along, shipping sends `SHIPMENT_SHIPPED`, `SHIPMENT_OUT_FOR_DELIVERY` and `SHIPMENT_DELIVERED` on `shipment-events`. Orders applies each one, keeps the courier and tracking number, and records `ORDER_SHIPPED`, `ORDER_OUT_FOR_DELIVERY` or `ORDER_DELIVERED` so notifications can email the customer.

The status times come from the `occurredAt` of the shipping event, so a message that waited in Kafka still records when the parcel really moved.

On delivery, orders sets the last day to return from the `return_window_days` setting at that moment and stores it on the order. Changing the setting later, through `PUT /api/orders/admin/settings`, only affects orders delivered after the change. An admin can give one order more days with `POST /api/orders/admin/orders/{id}/extend-return`, also after a rejected return. A return asked for after the last day gets 409 with the date the window closed.

### Return deadline test tool

Testing what a customer sees when a window closes would mean waiting days. With `DEMO_TOOLS_ENABLED=true`, staff can set one delivered order's last day to any time with `POST /api/orders/admin/orders/{id}/return-deadline` and a body such as `{"returnWindowEndsAt": "2026-11-28T08:30:00Z"}`.

- A time in the past closes the window at once. A time in the future opens it until then.
- The time needs a zone, such as `Z` or `+05:30`, and can be at most 365 days from now.
- Orders records `RETURN_WINDOW_CHANGED`, and the customer gets an email with the new last day, or that the window has closed.
- `GET /api/orders/admin/settings` reports `demoToolsEnabled`, so the admin app shows the tool only when it works.

> [!WARNING]
> Keep `DEMO_TOOLS_ENABLED` off anywhere real customers shop. With it off, the route answers 404 as if it did not exist.

## Returns

A customer can ask for a return as many times as they like while the window is open. Each request becomes a row in `return_requests` and moves the order to `RETURN_REQUESTED`.

- An approval moves the order to `RETURNED` and starts the refund.
- A rejection moves the order back to `DELIVERED`, keeps the reason on that request, and lets the customer ask again with a new reason.

Only the last day to return ends returns. The order's `returnReason` and `returnRejectionReason` describe the latest request, and `returnRequests` in the API lists all of them, oldest first, so staff see earlier rejections before they decide.

## How events reach Kafka

Every status change saves its events to the `outbox_events` table in the same transaction as the change. A relay in the service sends unsent rows to Kafka every half second, oldest first, and marks each one sent after Kafka confirms it. If Kafka refuses one, the relay stops and tries again on the next run, so events never leave out of order.

So a cancel can never send `ORDER_CANCELLED` and lose `REFUND_REQUESTED`, and a customer can check out while Kafka is down. Their order waits in `PENDING_PAYMENT` until Kafka is back, then gets charged.

Running two or more replicas is safe. Each relay run takes a PostgreSQL advisory lock, and a replica that cannot get it skips the run.

[docs/events.md](../../docs/events.md#how-orders-publishes) has the full reasoning.

## Run it locally

Create the database first, for example:

```sql
CREATE USER orders WITH PASSWORD 'change-me';
CREATE DATABASE orders OWNER orders;
```

Then:

```bash
set -a; source .env.example; set +a
./mvnw spring-boot:run
```

Or build the jar and run it:

```bash
./mvnw package
java -jar target/orders.jar
```

The jar lands at `target/orders.jar`.

Check it:

```bash
curl -s localhost:8003/health/ready
curl -s localhost:8003/api/orders -H "Authorization: Bearer $TOKEN"
```

## Run the tests

```bash
./mvnw test
```

The tests cover pricing, which action is allowed from which status, the return window and its extension, repeat return requests after a rejection, how parcel updates change an order, the JSON shape of the events, the outbox relay (order, stopping at the first failure, the lock), and the 401 answers for a missing or refused login token. They need no database and no Kafka.

## Health, metrics and logs

| Path | Answers |
|---|---|
| `GET /health/live` | 200 while the process runs |
| `GET /health/ready` | 200 when PostgreSQL answers, 503 when it does not |
| `GET /metrics` | Prometheus metrics from Micrometer, including JVM memory, HTTP requests, the connection pool and Kafka clients |

Two metrics are about the outbox:

| Metric | Meaning |
|---|---|
| `orders_outbox_pending_events` | Events saved and not yet sent. Near 0 when healthy. If it keeps growing, orders cannot reach Kafka |
| `orders_outbox_sent_events_total{type=...}` | Events the relay sent, by event type |

Logs are JSON lines in the Elastic Common Schema format on stdout.

On SIGTERM, the service stops taking new requests and gives running ones up to 20 seconds to finish.

The JVM sizes its heap from the memory it can see. When you cap the memory of the process, also set `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=75` or similar, or the JVM may plan for more memory than the cap allows.

## Files

| Path | What it holds |
|---|---|
| `domain/ShopOrder.java` | The order and every status rule. It is not called `Order`, because ORDER is a reserved word in SQL |
| `domain/ReturnRequest.java` | One return request and its decision |
| `domain/Pricing.java` | Subtotal, shipping and GST |
| `service/CheckoutService.java` | The checkout steps |
| `service/OrderService.java` | Customer and admin actions, admin stats |
| `service/PaymentResultService.java` | Applies payment results from Kafka |
| `service/ShipmentUpdateService.java` | Applies parcel updates from Kafka |
| `service/SettingsService.java` | Reads and changes the return window setting |
| `service/DemoTools.java` | The `DEMO_TOOLS_ENABLED` switch for staff test tools |
| `service/ReturnDeadlines.java` | Reads and checks the time sent to the return deadline test tool |
| `events/` | Event JSON, the outbox writer, store and relay, and the payment-events and shipment-events listeners |
| `clients/` | HTTP calls to users, cart and catalog |
| `auth/TokenReader.java` | Checks login tokens |
| `api/` | Controllers, health and the error format |
| `src/main/resources/application.yml` | Settings, mapped to the environment variables above |
