# Task 11: Kafka goes down, the shop keeps selling

Stop Kafka while customers are buying. Customers can still place orders, and once Kafka is back, every order is paid and every email goes out.

## What you'll learn

- What the outbox pattern protects, and what it cannot.
- Which parts of the shop need Kafka right away and which can wait.
- Watching a system catch up after an outage.

## Before you start

- Task 2 or task 5, and task 8 helps.
- [How orders publishes](../events.md#how-orders-publishes).

## How to measure

**What these numbers mean.** Every shared system fails sometimes, and Kafka is shared by seven services. When it fails, the business wants to know two things. Could customers still buy? And did every order come through in the end? A design that keeps selling and catches up afterwards turns an outage into a short delay.

### 1. Checkouts that worked while Kafka was down

Stop Kafka, then place three orders in the shop. Count how many checkouts answered with an order number.

### 2. Events waiting

While Kafka is down, read the outbox metric from orders:

```bash
curl -s <orders address>/metrics | grep '^orders_outbox_pending_events'
```

It prints one line. With nothing waiting, it looks like this:

```
orders_outbox_pending_events{service="orders"} 0.0
```

The number at the end is how many events wait to be sent. Note the highest number you see.

### 3. Minutes to catch up

Start Kafka again and note the time. Read the metric every few seconds until it is `0`, and note the time again. Then check that all three orders are `PAID` and that Mailpit has their emails.

### Your results table

| Number | Result |
|---|---|
| Checkouts that worked with Kafka down | out of 3 |
| Most events waiting | |
| Minutes to catch up after Kafka returned | |
| Orders paid in the end | out of 3 |

## Hints

<details>
<summary>Hint 1, what to expect</summary>

Checkout writes the order and its events to PostgreSQL in one transaction, then answers. Sending to Kafka happens later. So checkout works with Kafka down, but the order stays "waiting for payment" until Kafka is back.
</details>

<details>
<summary>Hint 2, what to watch</summary>

- `orders_outbox_pending_events` grows while Kafka is down.
- The orders logs show the relay failing and trying again.
- Mailpit gets no order emails until Kafka is back.
</details>

<details>
<summary>Hint 3, the order of events</summary>

When Kafka is back, check that each order's events arrived in the order they happened. The relay stops at the first event Kafka refuses, so a later event never jumps ahead.
</details>

## Done when

- You placed three orders with Kafka stopped, and each checkout answered.
- After Kafka came back, all three became paid, and every email arrived in Mailpit.
- The outbox metric went back to zero.
- You wrote down which customer actions fail while Kafka is down, and which only wait.
