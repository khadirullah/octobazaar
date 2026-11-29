# Task 4: run the services on Kubernetes

Run the twelve images on a Kubernetes cluster. For this task, keep the data stores and Kafka outside the cluster, for example in Compose from task 2. Task 5 brings them in.

In part 1 you get the pods running the plain way. In part 2 you add what keeps them serving while they restart, update and run out of memory.

## What you'll learn

- Deployments, Services, ConfigMaps and Secrets.
- Liveness and readiness probes, and what Kubernetes does when each one fails.
- An Ingress that sends each path to the right service.
- Requests and limits for CPU and memory.

## Before you start

- Task 1, with images in a registry the cluster can pull from.
- The routing table in [docs/api.md](../api.md#routing).
- Kubernetes pages on [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/), [probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) and [Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/).

## How to measure

**What these numbers mean.** Every deploy of a new version replaces the running pods. In a company that happens several times a day, during business hours, while customers shop. If customers see errors during every deploy, teams start deploying less often, at night, in big risky batches. The goal is a deploy that nobody outside the team notices.

You record these numbers, once after part 1 and once after part 2.

### 1. Failed requests during a deploy

Start the [request watcher](README.md#the-request-watcher) against the shop. In another terminal, restart catalog the same way a new version would roll out, and wait for it to finish:

```bash
kubectl rollout restart deployment/catalog
kubectl rollout status deployment/catalog
```

Wait ten more seconds, stop the watcher and count the failed seconds. Do it three times and keep the middle number.

### 2. Failed requests while the database restarts

Start the watcher again, then restart MongoDB outside the cluster, for example with `docker compose restart mongo`. Count the failed seconds, and look at the pods:

```bash
kubectl get pods
```

The `RESTARTS` column counts how many times Kubernetes restarted each container. Write down catalog's number before and after.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Failed seconds during a catalog deploy | | |
| Failed seconds while MongoDB restarts | | |
| catalog restarts when MongoDB restarts, liveness on `/health/ready` | not measured | |
| catalog restarts when MongoDB restarts, liveness on `/health/live` | not measured | |

## Part 1, make it work

For each of the twelve:

- A Deployment with one replica, and the settings written straight into it as environment variables.
- A Service, so the others can reach it by name.

Reach the shop with `kubectl port-forward` to the web Service. The Kubernetes page on [port forwarding](https://kubernetes.io/docs/tasks/access-application-cluster/port-forward-access-application-cluster/) shows how.

<details>
<summary>Hint 1, reaching the stores outside the cluster</summary>

The pods need the address of the machine running Compose, not `localhost`. Inside a pod, `localhost` is the pod itself.
</details>

### Done when, part 1

- `kubectl get pods` shows every pod `Running`.
- The shop works through the port forward.
- The part 1 column of your results table is filled in.

## Part 2, make it better

Apply these one at a time and rerun the measurements after each:

1. **Readiness probes** on `/health/ready`, so a pod gets traffic only once it can serve it.
2. **Liveness probes** on `/health/live`, so a stuck process is restarted. First point it at `/health/ready` on purpose, restart MongoDB and watch catalog's `RESTARTS` climb. Then point it at `/health/live` and measure again.
3. **Startup probes** for the slow starters, so the liveness probe does not kill them while they start.
4. **ConfigMaps and Secrets** instead of settings written into the Deployment.
5. **Requests and limits** for CPU and memory.
6. **An Ingress** in place of the port forward.

<details>
<summary>Hint 2, the two health paths</summary>

Every service has two health paths:

- `/health/live` says the process is alive. If it fails, Kubernetes restarts the container.
- `/health/ready` also checks the database. If it fails, Kubernetes stops sending traffic but leaves the container running.

Pointing the liveness probe at `/health/ready` restarts every pod when the database blinks. That makes an outage worse. Your second measurement shows it, with the wrong path and then the right one.
</details>

<details>
<summary>Hint 3, why a deploy fails without a readiness probe</summary>

During a rollout, Kubernetes starts the new pod, then stops the old one once the new one counts as ready. Without a readiness probe, a pod counts as ready the moment its process starts, before it has connected to its database. Traffic reaches it too early.
</details>

<details>
<summary>Hint 4, the Ingress</summary>

Each `/api/<service>` path goes to its service, with the path left as it is. Every other path goes to the web app. Never route `/internal/` from the outside. Those paths are for calls between services.
</details>

<details>
<summary>Hint 5, ConfigMap or Secret</summary>

Service addresses and `LOG_LEVEL` go in a ConfigMap. `JWT_SECRET`, `INTERNAL_TOKEN`, support's `SECRET_KEY_BASE` and database passwords go in a Secret. support refuses to start in production without `SECRET_KEY_BASE`, so its pod shows the missing name in its log. A Secret is only base64 encoded, not encrypted, so it must not end up in git. Task 12 handles that properly.
</details>

<details>
<summary>Hint 6, the Kotlin service</summary>

invoices runs on the JVM. It takes a few seconds to start, more with a small CPU limit, so it is one of the slow starters that needs a startup probe. Its heap follows the container's memory limit. Look up `-XX:MaxRAMPercentage` and leave room outside the heap for threads and PDF work.

`INVOICE_DIR` is a plain folder inside the container for now. A new pod starts with an empty folder, so every PDF made before it is gone, while PostgreSQL still lists them. Download an invoice, delete the pod and try again to see the error. Task 5 fixes that with a volume.
</details>

### Done when, part 2

- A catalog deploy fails zero seconds, or one at most. A pod that is shutting down can still get a request for a moment. [Task 9](09-graceful-shutdown.md) explains why and closes that gap.
- With the liveness probe on `/health/live`, a MongoDB restart does not restart catalog.
- The smoke test passes against the Ingress address.
- `curl <ingress address>/internal/stock/reserve` from outside does not reach catalog.
