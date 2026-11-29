# Task 22: the Istio service mesh

**Optional.** Do this one if you want to. Nothing else depends on it.

Put the shop inside Istio, a service mesh. Encrypt every call between services, send a small share of traffic to a new version of one service, and find out what checkout does when a service it calls gets slow.

In part 1 you add the mesh and lock it down. In part 2 you use it to control traffic, then compare the two ways Istio can run.

> **Memory.** Istio adds a control plane and a proxy for every pod. On a kind cluster with the whole shop, expect about 2 GB more memory in use. Check `free -m` before you start. If your machine has 8 GB, run this on EKS, or on kind with only the services a step needs.

## What you'll learn

- What a service mesh is. It is a proxy beside every service that handles the network for it, so encryption, retries and traffic rules need no change to the code.
- Mutual TLS. Both sides of a call prove who they are with a certificate, and the traffic is encrypted. Istio issues and rotates the certificates for you.
- A canary release. A new version gets a small share of real traffic first, and the rest stays on the old version until the new one proves itself.
- Timeouts, retries and fault injection. Fault injection means making a service slow or failing on purpose, to see what the services that call it do.
- Sidecar mode and ambient mode. Sidecar mode puts one proxy in every pod. Ambient mode uses one shared proxy per node, plus optional proxies for the traffic rules.

## Before you start

- Tasks 4, 8 and 13.
- The Istio docs on [getting started](https://istio.io/latest/docs/setup/getting-started/), [ambient mode](https://istio.io/latest/docs/ambient/), [mutual TLS migration](https://istio.io/latest/docs/tasks/security/authentication/mtls-migration/), [traffic shifting](https://istio.io/latest/docs/tasks/traffic-management/traffic-shifting/), [request timeouts](https://istio.io/latest/docs/tasks/traffic-management/request-timeouts/) and [fault injection](https://istio.io/latest/docs/tasks/traffic-management/fault-injection/).
- [Kiali](https://kiali.io/docs/), which draws the calls between services as a live graph.

## How to measure

**What these numbers mean.** Banks, payment companies and anyone handling health data must show that traffic inside the cluster is encrypted, and that a service only accepts calls from the services meant to call it. A mesh gives both without touching the code, but it costs memory on every node and a little time on every request. A team choosing a mesh has to know both sides. A canary is how big companies ship on a Friday. If the new version is bad, only a small share of customers see it, for a few minutes.

You record these numbers, once without the mesh, once after part 1 and once after part 2.

### 1. Extra time per request

Send load at the orders list, the same way as in task 10, and read the `95%` line:

```bash
hey -z 1m -c 20 \
  -H "Authorization: Bearer $TOKEN" \
  <shop address>/api/orders
```

### 2. Memory in use

```bash
kubectl top pods -A --no-headers | awk '{sum += $4} END {print sum " Mi"}'
```

`kubectl top` needs the metrics server from task 10. The fourth column is memory in mebibytes, and `awk` adds it up for every pod.

### 3. Calls that are not encrypted

In Kiali's graph, turn on the security display. A padlock marks calls protected by mutual TLS. Count the calls between services that have no padlock.

### 4. What the customer sees when catalog is slow

During checkout, orders asks catalog to reserve stock. Make catalog answer that call 3 seconds late, then place five orders through the shop. Write down how long each checkout took, and how many failed.

### Your results table

| Number | No mesh | Part 1 | Part 2 |
|---|---|---|---|
| 95% of requests faster than | | | |
| Memory in use, all pods | | | |
| Calls between services without mutual TLS | | | |
| Checkout time with catalog 3 seconds late | | | |
| Failed checkouts out of five | | | |

## Part 1, make it work

1. Install Istio in sidecar mode, and label the shop's namespace so new pods get a proxy. Restart every Deployment. Each pod now shows `2/2` containers.
2. Run the smoke test.
3. Install Kiali and Prometheus as the getting started guide shows, and look at the graph while the smoke test runs.
4. Turn on strict mutual TLS for the namespace with a PeerAuthentication. Start a throwaway pod in another namespace with no proxy, and prove it can no longer call any shop service.

<details>
<summary>Hint 1, a pod starts before its proxy</summary>

When an app starts faster than its proxy, its first calls to the database or Kafka fail and the pod restarts once. Istio has a setting that holds the app until the proxy is ready. Search the docs for `holdApplicationUntilProxyStarts`.
</details>

<details>
<summary>Hint 2, Jobs that never finish</summary>

The migration Jobs from task 6 run to the end, but the proxy beside them keeps running, so the Job never completes. Read how Istio uses Kubernetes native sidecar containers, which stop on their own when the main container ends.
</details>

<details>
<summary>Hint 3, Kafka and the databases</summary>

The mesh handles more than HTTP, but it has to know what each port carries. Name the Service ports, or set `appProtocol`, for Kafka, PostgreSQL, MySQL, MongoDB and Redis. If they run outside the cluster, as in task 17, the calls to them leave the mesh, and mutual TLS does not cover them.
</details>

### Done when, part 1

- Every shop pod has a proxy, and the smoke test passes.
- Kiali shows a padlock on every call between services.
- A pod outside the mesh cannot reach any shop service.

## Part 2, make it better

1. **A canary for reviews.** Deploy a second reviews Deployment labelled `version: v2`, from a new image tag. Send 10% of reviews traffic to it and 90% to the old one. Watch both in Kiali, then move to 50%, then 100%.
2. **A timeout and retries for the stock call.** Give the call from orders to catalog a timeout and a small number of retries. Run measure 4 again.
3. **Fault injection.** Make 50% of the calls from orders to catalog fail with `503`. Place five orders and write down what each customer sees. Then remove the fault.
4. **Ambient mode.** Switch the namespace from sidecars to ambient mode and run measures 1 and 2 again.

<details>
<summary>Hint 4, retries are not free</summary>

A retry repeats the request. Reserving stock twice for one order would be a bug, so read [how stock works](../../services/catalog/README.md#how-stock-works) before you retry a call that changes data. Retries are always safe on calls that only read.
</details>

### Done when, part 2

- 10% of reviews requests reached `v2`, then all of them, with no failed requests on the way.
- With catalog slow, checkout ends within your timeout, with either an order or a clear error, never a page that spins forever.
- Your table has all three columns, and you can say which mode you would run in production and why.
