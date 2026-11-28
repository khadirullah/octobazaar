# Task 10: three copies of orders, one sender

Run orders with more than one replica and prove two things. Every replica serves requests, and only one replica at a time sends events to Kafka.

In part 1 you scale by hand while the shop is under load. In part 2 Kubernetes scales for you.

## What you'll learn

- Load testing, and reading its results.
- Scaling by hand, then with a Horizontal Pod Autoscaler.
- A PostgreSQL advisory lock, which is a lock named by a number that the app takes and releases itself.
- Why a background job inside a web service needs care once there are several copies.

## Before you start

- Task 4.
- [How orders publishes](../events.md#how-orders-publishes) in docs/events.md.
- Kubernetes docs on the [Horizontal Pod Autoscaler](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/), PostgreSQL docs on [advisory locks](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS), and the [hey](https://github.com/rakyll/hey) load tool. [k6](https://grafana.com/docs/k6/latest/) works too.

## How to measure

**What these numbers mean.** A sale starts at 8 PM and ten times the usual customers arrive at once. If the shop slows down, customers leave and buy elsewhere. If someone has to notice and scale by hand, the first ten minutes of the sale are already lost. The shop should grow on its own, and shrink again afterwards, because idle pods still cost money.

You record these numbers, once after part 1 and once after part 2.

### 1. Requests per second and slow requests under load

Log in as a customer and keep the token, as in [task 7](07-database-upgrades.md#2-downtime). Then send load at the orders list for two minutes, from 50 connections at once:

```bash
hey -z 2m -c 50 \
  -H "Authorization: Bearer $TOKEN" \
  <shop address>/api/orders
```

| Option | Meaning |
|---|---|
| `-z 2m` | Keep sending for two minutes |
| `-c 50` | 50 connections at the same time |
| `-H` | Send the login token with every request |

When it ends, `hey` prints a summary. Read three parts of it:

- `Requests/sec`, how many requests the shop answered each second.
- `Latency distribution`, the line starting with `95%`. 95 out of 100 requests were faster than this time. It shows what the slowest customers feel.
- `Status code distribution`. Anything other than `[200]` is a failed request.

### 2. Pods over time

During the load, watch the orders pods in another terminal:

```bash
kubectl get pods -l <orders label> --watch
```

Write down how many pods ran at the start, at the busiest moment and five minutes after the load stopped.

### 3. Events sent twice

Every order event carries an `eventId`. After the load test, read the topic and check that no `eventId` appears twice:

```bash
kafka-console-consumer.sh --bootstrap-server <broker> \
  --topic order-events --from-beginning --timeout-ms 10000 \
  | jq -r .eventId | sort | uniq -d | wc -l
```

`uniq -d` prints only the lines that appear more than once, so this prints `0` when nothing was sent twice.

One repeat is allowed by design. If an orders pod stops right after Kafka confirms an event but before the pod marks it as sent, the event goes out again, and every consumer skips it. In a normal load test with no pod killed, the count is zero.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Requests per second | | |
| 95% of requests faster than | | |
| Failed requests | | |
| Pods at start, busiest, after | | |
| Events sent twice | | |

## Part 1, make it work

Run the load test with one orders replica. In the middle of it, scale by hand:

```bash
kubectl scale deployment/orders --replicas=3
```

Then run the load test again with three replicas from the start, and compare.

<details>
<summary>Hint 1, see the lock</summary>

orders takes advisory lock `4200917` each time its outbox relay runs. While it is held, PostgreSQL lists it:

```sql
SELECT pid, granted FROM pg_locks WHERE locktype = 'advisory';
```
</details>

<details>
<summary>Hint 2, hold the lock yourself</summary>

Take the same lock from `psql` and keep that session open. Place an order. The order is saved, but no replica sends its events until you release the lock. The metric `orders_outbox_pending_events` shows them waiting.
</details>

### Done when, part 1

- All three orders pods take requests. Each pod's `http_server_requests_seconds_count` metric goes up.
- No event was sent twice.
- With the lock held in `psql`, events wait, and they all go out once you release it.

## Part 2, make it better

1. **CPU requests** on the orders pods. The autoscaler measures CPU use as a share of the request, so without a request it cannot work.
2. **The metrics server** in the cluster, which the autoscaler reads.
3. **A Horizontal Pod Autoscaler** for orders, with a minimum and maximum number of pods.

Run the same load test and watch the autoscaler decide:

```bash
kubectl get hpa orders --watch
```

<details>
<summary>Hint 3, it scales down slowly on purpose</summary>

By default, the autoscaler waits five minutes before it removes pods, so a short dip in traffic does not remove pods that are needed a minute later. Read about the scale-down stabilization window before you decide it is broken.
</details>

### Done when, part 2

- The autoscaler adds pods under load and removes them after, with nobody running `kubectl scale`.
- Your table shows requests per second and the 95% line for part 1 and part 2.
- Still no event was sent twice.
