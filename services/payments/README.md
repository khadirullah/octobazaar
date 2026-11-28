# payments

The fake payment gateway for Octobazaar, written in C# on .NET 10 with PostgreSQL.

No real money moves. It accepts only the six test cards below and turns away every other card number, even a valid one, so nobody can type a real card into the demo.

## What it does

1. At checkout the browser sends the card number, expiry, CVV and name here, never to the orders service. Payments checks them and answers with a token such as `tok_3f9a...`.
2. Checkout passes only that token to orders. Orders publishes `ORDER_CREATED` to Kafka.
3. Payments reads `ORDER_CREATED`, charges the token and publishes `PAYMENT_SUCCEEDED` or `PAYMENT_FAILED` to `payment-events`.
4. When orders publishes `REFUND_REQUESTED` after a cancel or a return, payments records the refund and publishes `REFUND_SUCCEEDED`.

The database keeps the card brand, the last 4 digits and the expiry. It never stores the full number or the CVV, and neither appears in the logs.

## Test cards

| Card number | Brand | Result |
|---|---|---|
| 4242 4242 4242 4242 | Visa | Paid |
| 5555 5555 5555 4444 | Mastercard | Paid |
| 4000 0027 6000 3184 | Visa | Asks for an OTP by email, then paid |
| 4000 0000 0000 0002 | Visa | Declined: "Card declined" |
| 4000 0000 0000 9995 | Visa | Declined: "Not enough funds" |
| 4000 0000 0000 0127 | Visa | Declined: "Wrong CVV" |

Any expiry in the future and any 3-digit CVV work. A two-digit year such as `29` means 2029. The checks run in this order, and the first one that fails is the error you get:

1. The name on the card is filled in.
2. The number passes the Luhn checksum, the check digit rule every real card follows.
3. The number is one of the test cards.
4. The expiry month is 1 to 12 and the card has not expired. A card works until the last day of its expiry month.
5. The CVV is exactly 3 digits.

The OTP card emails a 6-digit code through the notifications service. The code lasts 5 minutes and allows 5 wrong tries. You can ask for a new one after 60 seconds, and the database stores only a hash of it. A token pays for one order only and expires 30 minutes after it was made.

## API

The full contract is in [docs/api.md](../../docs/api.md). Every route except `test-cards` needs a login token from the users service.

| Method and path | What it does |
|---|---|
| `GET /api/payments/test-cards` | Lists the test cards for the checkout page |
| `POST /api/payments/tokens` | Checks a card and returns a token, 201 |
| `POST /api/payments/tokens/{token}/verify-otp` | Checks the card OTP and makes the token usable |
| `POST /api/payments/tokens/{token}/resend-otp` | Sends a new card OTP, 429 if the last one went out under 60 seconds ago |
| `GET /health/live` | 200 while the process runs |
| `GET /health/ready` | 200 when PostgreSQL answers and the tables exist, 503 otherwise |
| `GET /metrics` | Prometheus metrics |

`tokens` and `verify-otp` need a JSON body with `Content-Type: application/json`. Without one, a logged-in caller gets 400 and a caller with no login token gets 401.

An example token request:

```bash
curl -X POST http://localhost:8004/api/payments/tokens \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"cardNumber":"4242 4242 4242 4242","expMonth":12,"expYear":2030,"cvv":"123","nameOnCard":"Demo Customer"}'
```

```json
{"token":"tok_5c0e...","status":"ACTIVE","cardBrand":"Visa","cardLast4":"4242"}
```

## What it needs

- The .NET 10 SDK to build, or the ASP.NET Core 10 runtime to run a build.
- PostgreSQL 19 with an empty database for payments.
- Kafka with the topics `order-events` and `payment-events`. Payments does not create them.
- The notifications service, only for the OTP card.

## Environment variables

| Variable | Example | Meaning |
|---|---|---|
| `PORT` | `8004` | HTTP port. Defaults to 8004 |
| `DB_CONNECTION` | `Host=localhost;Port=5432;Database=payments;Username=payments;Password=...` | Npgsql connection string |
| `KAFKA_BROKERS` | `localhost:9092` | Comma-separated broker list |
| `JWT_SECRET` | 32 or more characters | Same secret the users service signs tokens with. Also the key for the card OTP hashes |
| `INTERNAL_TOKEN` | random string | Sent as `X-Internal-Token` when asking notifications for an email |
| `NOTIFICATIONS_URL` | `http://localhost:8005` | Where the notifications service listens |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

The app refuses to start when a variable without a default is missing, and prints which one.

Copy `.env.example` to `.env` and fill in real values. The connection string is in quotes because it contains semicolons, which the shell would otherwise read as the end of a command.

## Database tables

`src/Octobazaar.Payments/migrations/` holds the SQL files, built into the dll. The migrate command applies the new ones in name order and records each in `schema_migrations`, so running it twice is safe. It also takes a PostgreSQL advisory lock, a lock that only lasts for the session, so two copies started at once wait for each other.

| Table | Holds |
|---|---|
| `card_tokens` | One row per token: owner, brand, last 4, expiry, which test card it was, status and the hashed OTP |
| `payments` | One row per order charged, success or failure |
| `refunds` | At most one refund per order |
| `processed_events` | Every Kafka `eventId` already handled, so a repeat is skipped |

The app itself never changes the tables. Run the migrate command before the first start and after every update that adds a migration file. Until then, `/health/ready` answers 503 with "tables missing, run the migrate command".

## Run it locally

```bash
cp .env.example .env          # then edit .env
set -a; source .env; set +a   # export every line as an environment variable

dotnet build
dotnet run --project src/Octobazaar.Payments -- migrate
dotnet run --project src/Octobazaar.Payments
```

From a published build, the same two commands are:

```bash
dotnet publish src/Octobazaar.Payments -c Release -o out
dotnet out/Octobazaar.Payments.dll migrate
dotnet out/Octobazaar.Payments.dll
```

## Run the tests

```bash
dotnet test
```

The tests cover the Luhn check, card brands, the result of each test card, the expiry and CVV rules, the OTP rules, the 401 answers for a missing or refused login token, the 400 answers for a missing or broken JSON body, the Kafka message format and the embedded migrations. They need no database or Kafka.

## How the Kafka side behaves

- It reads `order-events` as consumer group `payments` and commits an offset only after the event is fully handled. If the process dies halfway, the next copy gets the same event again.
- Each event runs in one database transaction that also stores its `eventId`. A repeat finds the `eventId` and is skipped, so no order is charged twice.
- The reply goes to `payment-events` before the transaction commits, and its `eventId` comes from the incoming event's id. If the same event is ever handled twice, both replies carry the same id and orders can drop the second.
- If the database or Kafka fails while handling an event, the consumer goes back to the same offset and tries again every 5 seconds.
- If the topic does not exist yet, it logs a warning and keeps trying.
- On SIGTERM it finishes the current event, leaves the consumer group and exits, so another copy takes over at once.

## Metrics

Besides the standard HTTP and process metrics:

| Metric | Labels |
|---|---|
| `payments_card_tokens_total` | `status`: `active`, `otp_required`, `rejected` |
| `payments_charges_total` | `result`: `succeeded`, `failed` |
| `payments_refunds_total` | |
| `payments_kafka_events_total` | `type`, `result` |
| `payments_otp_emails_total` | `result`: `sent`, `failed` |
