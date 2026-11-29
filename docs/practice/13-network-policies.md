# Task 13: network policies

Lock down the cluster network so each pod accepts traffic only from the pods that need to reach it.

In part 1 you block everything and watch the shop break. In part 2 you allow only the calls the shop needs, one at a time.

## What you'll learn

- NetworkPolicy, Kubernetes' firewall between pods.
- Drawing who calls whom before writing any rule.
- The limit of a NetworkPolicy. It sees addresses and ports, not URL paths.

## Before you start

- Task 5.
- [docs/architecture.md](../architecture.md) shows every call between services.
- The Kubernetes page on [network policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/).

## How to measure

**What these numbers mean.** By default, every pod in a cluster can reach every other pod. If an attacker gets into one weak pod, for example through a bug in a library, they can reach every database from there. Security reviews and audits ask which pod can talk to which. This task answers it with a table you test, not a diagram you hope is true.

### The connection test

Network policies choose pods by their labels. To test a connection "from cart", start a throwaway pod with the same labels as the cart pods and try to reach a target from it:

```bash
kubectl run probe --rm -it --restart=Never \
  --image=curlimages/curl \
  --labels=<cart's labels> \
  -- curl -s -m 3 -o /dev/null -w '%{http_code}\n' \
     http://notifications:8005/health/live
```

| Option | Meaning |
|---|---|
| `--rm` | Delete the probe pod when the command ends |
| `--labels` | Give the probe pod the same labels as the caller, so the policies treat it as cart |
| `-m 3` | Give up after 3 seconds |
| `-w '%{http_code}'` | Print only the HTTP status code |

`200` means the call got through. `000` means it was blocked or timed out.

### Your results table

Fill in one cell per caller and target, with what the test printed. Use the health path of each target, such as `/health/live`:

| Caller | catalog | users | cart | notifications | MySQL |
|---|---|---|---|---|---|
| cart | | | | | |
| orders | | | | | |
| payments | | | | | |
| support | | | | | |
| web | | | | | |

For a database, test the port from a `busybox` probe pod instead of `curl`:

```bash
kubectl run probe --rm -it --restart=Never \
  --image=busybox --labels=<caller's labels> \
  -- sh -c 'nc -z -w 3 <database host> <port> && echo open || echo blocked'
```

Fill the table three times: before part 1, after part 1 and after part 2.

## Part 1, make it work

Write one policy that blocks all incoming traffic to every pod in the namespace. Fill in the table again, then open the shop.

<details>
<summary>Hint 1, the network plugin must support it</summary>

A NetworkPolicy does nothing unless the cluster's network plugin enforces it. If your table looks the same before and after the block-everything policy, your plugin ignores policies. Fix that before you go on.
</details>

### Done when, part 1

- Every cell in the table shows a blocked call.
- The shop no longer works, and you can say which call fails first.

## Part 2, make it better

Add one allow rule per call the shop needs, and fill in the table after each.

<details>
<summary>Hint 2, who calls whom</summary>

| Caller | Calls |
|---|---|
| cart | catalog |
| orders | users, cart, catalog |
| users, payments | notifications |
| support | orders, notifications |
| the Ingress | catalog, users, cart, orders, payments, shipping, reviews, invoices, support, web, admin |
| Prometheus | every `/metrics` |

Each database is reached only by its own service. MySQL holds two of them, so both users and support reach the MySQL pod. Kafka is reached by catalog, orders, payments, shipping, reviews, invoices and notifications.
</details>

<details>
<summary>Hint 3, paths</summary>

cart must reach catalog for prices, so a NetworkPolicy cannot stop cart from calling catalog's `/internal/stock/reserve`. That path is protected by the `X-Internal-Token` header and by never routing `/internal/` through the Ingress. Write down which layer protects what.
</details>

### Done when, part 2

- Your table matches the "who calls whom" list exactly, and nothing more is open.
- The smoke test passes with every policy on.
- Prometheus still scrapes every target.
