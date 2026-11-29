# Task 8: monitoring with Prometheus and Grafana

Collect the metrics every service exposes, build one dashboard for the shop and add alerts that would tell you about a real problem.

In part 1 you collect the metrics and look at them by hand. In part 2 the system watches them for you and sends an alert.

## What you'll learn

- How Prometheus finds and scrapes targets.
- The four signals worth watching: traffic, errors, how long requests take, and how full things are.
- Alerts on symptoms the customer feels, not on every number that moves.
- Sending an alert somewhere a person will see it.

## Before you start

- Task 2 or task 4.
- Prometheus docs on [scrape configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/), [alerting rules](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/) and [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/), and the [Grafana docs](https://grafana.com/docs/grafana/latest/).

## How to measure

**What these numbers mean.** In a company, the worst way to learn about an outage is from a customer, or from the boss who heard it from a customer. The time between "it broke" and "the team knows" is called time to detect. Every minute of it is a minute of lost orders that nobody is fixing.

You record these numbers, once after part 1 and once after part 2.

### 1. Minutes to notice Kafka is down

Stop Kafka and write down the time:

```bash
docker compose stop kafka
date +%T
```

In Kubernetes, scale the Kafka StatefulSet to zero instead. Then place an order in the shop. It stays "waiting for payment".

Write down the time you first learn about it from the monitoring, without going to look on purpose. In part 1 nothing tells you, so write "never by itself". In part 2 it is the time the alert arrives. Start Kafka again afterwards.

### 2. Minutes to find the cause

Once you know something is wrong, time how long it takes to point at the cause using only the dashboards and logs, without reading the code. The cause here is "orders cannot reach Kafka".

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Minutes to notice Kafka is down | | |
| Minutes to find the cause | | |

## Part 1, make it work

Run Prometheus with a fixed list of targets, one per service, written by hand in its config. Open the Prometheus page, check that every target shows as up, and try a few queries on the metrics you find.

<details>
<summary>Hint 1, which services have metrics</summary>

Every service serves `/metrics`, except users. PHP starts fresh for every request, so it has nowhere to keep a counter. For users, watch its requests and errors at the Ingress or web server instead.
</details>

<details>
<summary>Hint 2, the two outbox metrics</summary>

orders and shipping save events in a table first and send them to Kafka afterwards. [docs/events.md](../events.md#how-orders-publishes) explains this outbox pattern. Two metrics count the events still waiting:

- `orders_outbox_pending_events`
- `shipping_outbox_pending_events`

A short bump is normal. A number that keeps growing means the service cannot reach Kafka.
</details>

### Done when, part 1

- Prometheus shows every target as up.
- You can find `orders_outbox_pending_events` and watch it grow while Kafka is stopped.
- The part 1 column of your results table is filled in.

## Part 2, make it better

1. **Targets found on their own.** In Kubernetes, Prometheus can discover pods instead of reading a fixed list. The [kube-prometheus-stack](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack) Helm chart sets this up.
2. **A Grafana dashboard** with requests, errors and response times for each service, plus Kafka lag.
3. **Alert rules**, such as an outbox metric that keeps growing for five minutes.
4. **Alertmanager**, sending the alert by email. Mailpit works for practice.
5. **A runbook line for every alert**: what it means and the first command to run.

<details>
<summary>Hint 3, Kafka lag</summary>

Lag is how many messages a consumer group has not read yet. The groups are `catalog`, `orders`, `payments`, `shipping`, `notifications`, `reviews` and `invoices`. High lag on `payments` means customers wait on the "waiting for payment" screen. High lag on `reviews` means a delivered order waits longer for its "Write a review" button. High lag on `invoices` means a paid order waits longer for its "Download invoice" button.
</details>

<details>
<summary>Hint 5, a folder that fills up</summary>

"How full things are" includes disks. invoices writes a PDF for every paid order and every refund, and reports the free space in its folder as `invoices_dir_free_bytes`. When the folder is full, new invoices fail, the service retries the same event, and its lag grows. Alert on the free space before that happens, not on the lag after it.

`invoices_file_errors_total` counts downloads whose PDF is missing or changed on disk. Any rise there is worth a look.
</details>

<details>
<summary>Hint 4, how fast an alert can fire</summary>

An alert with `for: 5m` fires only after the condition has held for five minutes. Add the scrape interval and the time Alertmanager waits before it sends. That sum is the fastest your part 2 number can be. Shorter waits mean faster alerts, and more false alarms.
</details>

<details>
<summary>Hint 6, an email that never arrives</summary>

When staff reply to a support ticket, support saves the reply first and then asks notifications to email the customer. If that email fails, the reply stays saved and the page shows no error, but the customer never hears about it. support counts each failure in `support_emails_failed_total`, with the email kind as a label. Stop notifications, send a staff reply from the admin app, and find the rise in Prometheus.

`support_order_checks_total` with `result="unavailable"` counts tickets refused because orders did not answer. Think about which of the two a customer would notice first.
</details>

### Done when, part 2

- An alert email arrives when Kafka is stopped, and a "resolved" email when it starts again.
- Your table shows minutes to notice in part 1 and part 2.
- Someone else could find the cause from your dashboard in a few minutes, using your runbook line.
