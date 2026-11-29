# notifications

Sends every email Octobazaar writes. Written in Python 3.15 with FastAPI. It has no database.

It gets work in three ways.

1. Users and payments call `POST /internal/emails/otp` to send a one-time code (OTP), such as the sign-up code or the fake bank code for a card payment.
2. Support calls `POST /internal/emails/support` when staff reply to a help ticket and when a ticket is closed.
3. It reads the Kafka topic `order-events` as consumer group `notifications` and emails the customer at every step of an order.

| Event | Email |
|---|---|
| `ORDER_PAID` | Order confirmed, with the items and the amount paid |
| `ORDER_CANCELLED` | Cancelled with a refund on the way, or payment failed with nothing charged |
| `ORDER_SHIPPED` | On its way, with the courier and tracking number |
| `ORDER_OUT_FOR_DELIVERY` | Arriving today |
| `ORDER_DELIVERED` | Delivered, with the last day to ask for a return |
| `RETURN_WINDOW_EXTENDED` | More time to return, with the new last day |
| `RETURN_WINDOW_CHANGED` | Staff set the last day by hand with the test tool. Either the new last day, or that the window has closed when that day has passed |
| `RETURN_REQUESTED`, `RETURN_APPROVED` | Each step of a return |
| `RETURN_REJECTED` | Not approved, with the reason. While the return window is still open, it adds the last day to ask again |
| `ORDER_REFUNDED` | Refund done |

Dates in emails are shown in India time, such as 5 December 2026.

| Support email `kind` | Email |
|---|---|
| `STAFF_REPLY` | "New reply on your ticket #42", with the reply quoted and a link to the ticket |
| `CLOSED` | "Ticket #42 is closed", saying who closed it and that a reply within 14 days opens it again |

Like every other email, both end with the demo line.

The routes are in [docs/api.md](../../docs/api.md#notifications-python-fastapi) and the events in [docs/events.md](../../docs/events.md).

## What it needs

- Python 3.15.
- A Kafka broker with the topic `order-events`.
- An SMTP server. Mailpit is the easiest for practice. It accepts every email and shows it in a web inbox, and nothing leaves your machine.

## Environment variables

| Variable | Example | What it is for |
|---|---|---|
| `PORT` | `8005` | HTTP port |
| `INTERNAL_TOKEN` | random string | Callers of `/internal/` must send it in `X-Internal-Token` |
| `KAFKA_BROKERS` | `localhost:9092` | Comma-separated list of brokers |
| `SMTP_HOST` | `localhost` | Mail server host |
| `SMTP_PORT` | `1025` | Mail server port. Mailpit uses 1025, Gmail and SES use 587 |
| `SMTP_USER` | empty | Leave empty when the server needs no login, as with Mailpit |
| `SMTP_PASSWORD` | empty | The SMTP password. For Gmail this is an app password, never your normal one |
| `SMTP_STARTTLS` | `false` | `true` for Gmail and SES, `false` for Mailpit |
| `MAIL_FROM` | `Octobazaar <no-reply@octobazaar.test>` | The From line |
| `SHOP_URL` | `http://localhost:5173` | Start of the order links in emails |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warning` or `error` |

`.env.example` lists them all.

### Mail server settings

| Server | `SMTP_HOST` | `SMTP_PORT` | `SMTP_STARTTLS` | Login |
|---|---|---|---|---|
| Mailpit | where Mailpit runs | `1025` | `false` | none |
| Gmail | `smtp.gmail.com` | `587` | `true` | your Gmail address and an app password. Needs 2-step verification on the account. About 500 emails a day |
| Amazon SES | `email-smtp.<region>.amazonaws.com` | `587` | `true` | SES SMTP credentials. In sandbox mode SES only sends to addresses you verified |

## Run it on your machine

```bash
python3.15 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # then edit the values
set -a; . ./.env; set +a    # export every line of .env
python -m app
```

Check it:

```bash
curl http://localhost:8005/health/live
curl http://localhost:8005/health/ready
curl http://localhost:8005/metrics
```

Send a test code by hand:

```bash
curl -X POST http://localhost:8005/internal/emails/otp \
  -H "Content-Type: application/json" \
  -H "X-Internal-Token: $INTERNAL_TOKEN" \
  -d '{"to":"demo.customer@example.com","name":"Demo","code":"482913","purpose":"VERIFY_EMAIL","expiresInMinutes":5}'
```

Send a support reply email by hand:

```bash
curl -X POST http://localhost:8005/internal/emails/support \
  -H "Content-Type: application/json" \
  -H "X-Internal-Token: $INTERNAL_TOKEN" \
  -d '{"to":"demo.customer@example.com","name":"Demo","ticketNumber":"42","subject":"Where is my parcel?","kind":"STAFF_REPLY","message":"It arrives tomorrow."}'
```

`message` is required for `STAFF_REPLY`. A `CLOSED` email takes `closedBy`, `customer` or `staff`, and `reopenDays`, 14 by default.

## Run the tests

```bash
pip install -r requirements-dev.txt
python -m pytest
```

The tests replace the SMTP server with a fake and need no Kafka. They cover the OTP and support routes, including a wrong token, a bad body and a refused email, and the wording of every email.

## Health checks

- `/health/live` answers while the process runs.
- `/health/ready` answers 503 when the Kafka consumer thread has stopped. It does not test the mail server, because opening an SMTP connection on every probe would be slow and some providers count it.

When Kafka is down, the consumer keeps retrying and the logs show the broker errors. The OTP and support routes keep working, since they only need the mail server.

## How Kafka messages are handled

- Offsets are committed by hand, after each message is dealt with. If the service stops halfway through a message, it reads that message again on the next start.
- Kafka can deliver a message twice. The service remembers the last 10,000 event ids and skips repeats. That list lives in memory, so a restart forgets it, and a message read again after a restart can send a repeat email.
- When the mail server refuses an order email, it tries 3 times with a short wait, then logs the failure, counts it in `notifications_emails_failed_total` and moves on. One bad email does not hold up the rest of the topic.
- When the topic does not exist yet, the log says so. Create `order-events` and the consumer picks it up.

On SIGTERM the app stops taking requests, the consumer finishes the message in hand, leaves the consumer group and closes.

## Metrics

| Metric | Labels | What it counts |
|---|---|---|
| `notifications_emails_sent_total` | `kind` | Emails the mail server accepted. `kind` is the OTP purpose, the event type, or `SUPPORT_STAFF_REPLY` and `SUPPORT_CLOSED` |
| `notifications_emails_failed_total` | `kind` | Emails that could not be sent |
| `notifications_kafka_events_total` | `type`, `result` | Events read, with results such as `emailed`, `ignored`, `duplicate` and `invalid` |
| `http_requests_total` | `method`, `route`, `status` | HTTP requests |
| `http_request_duration_seconds` | `method`, `route` | Request time |

## Logs

Every line on stdout is one JSON object, including uvicorn's own lines and the Kafka client's. OTP codes are never logged, and neither is the text of a support reply, only its kind and ticket number.

## Files

| Path | What it holds |
|---|---|
| `app/__main__.py` | Starts the server, `python -m app` |
| `app/main.py` | HTTP routes and the start and stop of the consumer |
| `app/consumer.py` | The Kafka consumer thread |
| `app/templates.py` | The subject and text of every email |
| `app/mailer.py` | The SMTP call |
