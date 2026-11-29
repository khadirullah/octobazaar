# Task 9: graceful shutdown and the stuck Kafka consumer

Make a Kafka consumer disappear the wrong way, watch an order get stuck for about 45 seconds, then set up the deployment so a normal shutdown never causes that.

## What you'll learn

- What Kubernetes does when it stops a pod, step by step.
- What a Kafka consumer group does when a member leaves politely, and when it vanishes.
- Why `terminationGracePeriodSeconds` and the app's own shutdown time must fit together.

## Before you start

- Task 4.
- The Kubernetes page on [pod termination](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#pod-termination) and the Kafka consumer setting `session.timeout.ms` in the [Kafka docs](https://kafka.apache.org/documentation/#consumerconfigs_session.timeout.ms).

## How to measure

**What these numbers mean.** Pods stop all the time in a cluster: every deploy, every node upgrade, every scale-down. Each stop is a chance to drop a customer's request or to leave a payment waiting. A team that deploys ten times a day needs every one of those stops to be invisible.

### 1. Seconds an order waits for payment

Log in as a customer and keep the token, as in [task 7](07-database-upgrades.md#2-downtime). Place an order in the shop and note its number. Then watch its status once a second:

```bash
while true; do
  printf '%s %s\n' "$(date +%T)" \
    "$(curl -s -H "Authorization: Bearer $TOKEN" <shop address>/api/orders/<order id> | jq -r .status)"
  sleep 1
done
```

The status goes from `PENDING_PAYMENT` to `PAID`. The seconds between the order and the first `PAID` line are your number. Stop the loop with Ctrl+C.

### 2. Failed requests during a rolling update

Start the [request watcher](README.md#the-request-watcher) and run `kubectl rollout restart` on a service, as in [task 4](04-kubernetes-basics.md#1-failed-requests-during-a-deploy). Count the failed seconds.

### Your results table

| Number | Force-delete | Normal delete |
|---|---|---|
| Seconds the order waited for payment | | |

| Number | Before your shutdown settings | After |
|---|---|---|
| Failed seconds during a rolling update | | |

## Hints

<details>
<summary>Hint 1, break it first</summary>

Place an order and, in the same second, force-delete the payments pod:

```bash
kubectl delete pod <payments pod> --grace-period=0 --force
```

The order can stay "waiting for payment" for about 45 seconds. Kafka still thinks the dead pod owns its partition until the session timeout runs out.
</details>

<details>
<summary>Hint 2, watch the group</summary>

Kafka ships a script that shows which member owns each partition and how far behind it is:

```bash
kafka-consumer-groups.sh --bootstrap-server <broker> --describe --group payments
```

Run it before, during and after the force-delete.
</details>

<details>
<summary>Hint 3, the normal path</summary>

On SIGTERM, payments, shipping, reviews, invoices and notifications finish the message in hand and leave the consumer group, so Kafka hands their partitions on at once. reviews and invoices first give running requests up to 15 seconds. orders and cart give running requests up to 20 seconds. support reads no Kafka at all. Its web server, Puma, gives running requests up to 15 seconds and then exits. Each service README says what it does.

Now do a plain `kubectl delete pod` and compare the timing.
</details>

## Done when

- You saw the 45-second wait with a force-delete, and no wait with a normal delete.
- You can say in order what happens between `kubectl delete pod` and the container exiting.
- `terminationGracePeriodSeconds` for each service is longer than that service's own shutdown time.
- A rolling update of payments during the smoke test does not fail the smoke test.
