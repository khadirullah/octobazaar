# Task 24: scaling on Kafka lag with KEDA

**Optional.** Do this one if you want to. Nothing else depends on it.

Scale notifications by how many order events are waiting for it, instead of by CPU. When a burst of orders arrives, more copies start and clear the queue. When the queue is empty, the extra copies go away.

In part 1 you build a backlog and clear it with a fixed number of pods. In part 2 KEDA picks the number for you.

## What you'll learn

- Consumer lag. For each partition, Kafka knows the newest message and the last one a consumer group finished. Lag is the gap between them, which is how many messages wait.
- Why CPU is the wrong signal for a consumer. A consumer waiting on an email server uses almost no CPU, while thousands of messages pile up.
- KEDA, which scales a Deployment from an outside signal such as Kafka lag. It creates and drives a Horizontal Pod Autoscaler for you.
- Why partitions cap the number of useful consumers. Each partition is read by only one member of a group at a time.

## Before you start

- Tasks 9, 10 and 11.
- KEDA's pages on [scaling Deployments](https://keda.sh/docs/latest/concepts/scaling-deployments/) and the [Kafka scaler](https://keda.sh/docs/latest/scalers/apache-kafka/), and Kafka's section on [consumer lag](https://kafka.apache.org/documentation/#basic_ops_consumer_lag).

> **Mail.** This task sends thousands of emails. Point notifications at Mailpit before you start, never at the real mail server from task 15.

## How to measure

**What these numbers mean.** A flash sale brings ten times the usual orders in five minutes. Every order needs a confirmation email. If the email queue takes an hour to drain, customers who paid see nothing, think the payment failed, and pay again or call support. The goal is for the backlog to clear within minutes, without running ten copies of notifications all day for a burst that happens twice a month.

You record these numbers, once after part 1 and once after part 2.

### 1. The lag

Kafka ships a script that shows the lag for each partition. This shell function adds up the `LAG` column, which is the sixth, and skips the header line:

```bash
lag() {
  kafka-consumer-groups.sh --bootstrap-server <broker> \
    --describe --group notifications \
    | awk '$6 ~ /^[0-9]+$/ {sum += $6} END {print sum}'
}
lag
```

### 2. Seconds to clear 5,000 waiting events

Stop notifications, put 5,000 events on `order-events`, start notifications again and time how long until the lag is 0:

```bash
time (until [ "$(lag)" = 0 ]; do sleep 5; done)
```

The brackets run the loop in a subshell, which still knows the `lag` function, so `time` measures the whole wait.

Hint 1 shows how to make the events.

### 3. Pods over time

Watch the notifications pods during measure 2, and write down the most that ran at once, and how many ran ten minutes after the lag reached 0.

### Your results table

| Number | Part 1, one pod | Part 1, three pods | Part 2 |
|---|---|---|---|
| Seconds to clear 5,000 events | | | |
| Most pods at once | | | |
| Pods ten minutes after | | | |

## Part 1, make it work

1. Find how many partitions `order-events` has:
   ```bash
   kafka-topics.sh --bootstrap-server <broker> --describe --topic order-events
   ```
2. Run measure 2 with one notifications pod.
3. Run it again with three pods, set by hand with `kubectl scale`.
4. Run it once more with more pods than partitions, and look at which pods get no partition in the `kafka-consumer-groups.sh` output.

<details>
<summary>Hint 1, making 5,000 events</summary>

Copy the `order-events` example from [docs/events.md](../events.md#order-events) into `event.json`, as one envelope with `"type": "ORDER_PAID"` and the order snapshot in `data`. Then give each copy its own `eventId`, because notifications skips repeats, and its own order id:

```bash
for i in $(seq 1 5000); do
  jq -c --arg id "$(cat /proc/sys/kernel/random/uuid)" --argjson n $((900000 + i)) \
    '.eventId = $id | .orderId = $n | .data.orderId = $n' event.json
done > events.jsonl
kafka-console-producer.sh --bootstrap-server <broker> --topic order-events < events.jsonl
```

The script sends them without a key, so Kafka spreads them over all partitions.
</details>

<details>
<summary>Hint 2, other services read the same events</summary>

Every group that reads `order-events` gets the 5,000 events too. For each `ORDER_PAID`, shipping opens a shipment and invoices writes a PDF, and the order ids do not exist in orders. Run this on a test environment you can reset afterwards, or scale the other consumers of `order-events` to zero while you test and reset their offsets to the end before starting them again. [docs/events.md](../events.md#kafka-events) lists who reads the topic.
</details>

### Done when, part 1

- Three pods cleared the backlog faster than one.
- You can show, from the `kafka-consumer-groups.sh` output, that pods beyond the partition count did nothing.

## Part 2, make it better

1. **Install KEDA** in its own namespace.
2. **A ScaledObject for notifications** with a Kafka trigger on the `notifications` group and the `order-events` topic. Pick a `lagThreshold`, which is the number of waiting messages one pod should handle. Set the maximum to the partition count.
3. **Remove any other autoscaler** on notifications. KEDA makes its own Horizontal Pod Autoscaler, and two autoscalers on one Deployment fight each other.
4. **Enough partitions.** If the backlog still clears too slowly at the maximum, more pods will not help. Only more partitions will. Add some and run measure 2 again.
5. **Run measure 2** and watch KEDA scale up, then back down.

<details>
<summary>Hint 3, why not scale to zero</summary>

KEDA can scale a consumer to zero pods when there is no lag. notifications also answers HTTP, because users and payments call it to send login and card codes, and support calls it to email ticket replies. With zero pods, those emails never arrive. Keep the minimum at one for any service that does more than read Kafka.
</details>

<details>
<summary>Hint 4, adding partitions changes order</summary>

The order id picks the partition. After you add partitions, new events for an order that is still in progress can land on a different partition than its earlier events, so they may be read out of order. Add partitions at a quiet time, and read [Kafka events](../events.md#kafka-events) to see which consumers care about order.
</details>

### Done when, part 2

- The backlog cleared with no one running `kubectl scale`, faster than with one pod.
- Pods went back to the minimum after the lag reached 0.
- Your table shows all three columns.
