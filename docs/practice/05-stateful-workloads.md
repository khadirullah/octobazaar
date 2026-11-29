# Task 5: the data stores inside Kubernetes

Move MongoDB, MySQL, PostgreSQL, Redis and Kafka into the cluster. Then write a short comparison with the services AWS runs for you.

In part 1 you run a database the way you run a normal app, and watch the data disappear. In part 2 you run it the way a database needs.

## What you'll learn

- StatefulSets, and how they differ from Deployments.
- Persistent volumes, and what happens to the data when a pod moves.
- Headless Services, which give each pod a stable name.
- Running Kafka in KRaft mode, which needs no ZooKeeper.

## Before you start

- Task 4.
- The Kubernetes page on [StatefulSets](https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/).

## How to measure

**What these numbers mean.** Pods are replaced all the time: a node is upgraded, a node fails, the cluster moves work around to save money. For the services that is harmless, because they keep nothing inside the pod. For a database, a pod replaced the wrong way means the shop's data is gone, and in a company that is the worst kind of outage, because a restart does not fix it.

You record these numbers, once after part 1 and once after part 2.

### 1. Products left after the database pod is replaced

Check the [product count](README.md#counting-products), which should print 24. Then delete the MongoDB pod, the way a node failure would, and wait for the new pod:

```bash
kubectl delete pod <mongodb pod>
kubectl get pods --watch
```

Stop the watch with Ctrl+C once the new pod is `Running`, then count the products again.

### 2. Orders left after the PostgreSQL pod is replaced

Place two orders in the shop first. Then count them from inside PostgreSQL:

```bash
kubectl exec <postgresql pod> -- \
  psql -U <orders user> -d orders -tc "SELECT count(*) FROM orders;"
```

Delete the PostgreSQL pod, wait for the new one, and count again. If the data is gone, the query fails with `relation "orders" does not exist`, because even the tables went with the pod.

### 3. Seconds until the database is back

Start the [request watcher](README.md#the-request-watcher), delete the MongoDB pod, and count the failed seconds.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Products after the MongoDB pod is replaced | | |
| Orders after the PostgreSQL pod is replaced | | |
| Failed seconds while MongoDB comes back | | |

## Part 1, make it work

Run each data store as a Deployment with one replica and no volume, behind a normal Service. Point the services at them, and check the shop works. Then take the measurements.

The products and orders disappear when the pod is replaced. That is the point of part 1. Afterwards, run the setup steps from task 6 or by hand again, so the tables and products come back.

<details>
<summary>Hint 1, five databases in one PostgreSQL</summary>

orders, payments, shipping, reviews and invoices each need their own database and user in the same PostgreSQL. The official image runs scripts from `/docker-entrypoint-initdb.d` on the first start only, when the data folder is empty.

MySQL works the same way with two databases, `users` and `support`, each with its own user. support's tickets go when the MySQL pod goes, like the orders do.
</details>

### Done when, part 1

- The shop works with every data store inside the cluster.
- You saw the products and orders disappear, and the part 1 column is filled in.

## Part 2, make it better

Apply these one store at a time. Start with Redis, which holds only carts, then PostgreSQL, MySQL, MongoDB and Kafka last:

1. **A StatefulSet** instead of a Deployment.
2. **A volume claim template**, so each pod gets its own persistent volume that stays when the pod is replaced.
3. **A headless Service**, so each pod has a stable name such as `postgres-0.postgres`.
4. **A readiness probe**, so services only connect once the store accepts connections.

<details>
<summary>Hint 2, Kafka addresses</summary>

A Kafka broker tells clients which address to use next. If that address only works inside the pod, the services connect once and then fail. Set the advertised listener to the pod's stable name from the headless Service.
</details>

<details>
<summary>Hint 3, the comparison</summary>

For each store, write down who does backups, upgrades and failover in each option. AWS has RDS for PostgreSQL and MySQL, ElastiCache for Redis and MSK for Kafka. For MongoDB, check what Amazon DocumentDB supports against what catalog uses, such as `findOneAndUpdate` and TTL indexes.
</details>

<details>
<summary>Hint 4, the invoice PDFs</summary>

invoices is a normal service, but it keeps its PDFs in `INVOICE_DIR`, and PostgreSQL only holds their numbers and checksums. Since task 4 those files vanish with every new pod. Give the folder a persistent volume claim of its own.

Two things to check. The container does not run as root, so a new volume may not be writable, and `/health/ready` stays red until it is. Look up `fsGroup`. And a `ReadWriteOnce` volume can be mounted on one node only, so think about what a second replica would need. Hint 3 in [task 14](14-images-on-s3-cloudfront.md#part-1-make-it-work) comes back to that.
</details>

### Done when, part 2

- The product count is still 24 after the MongoDB pod is replaced.
- The orders count is the same before and after the PostgreSQL pod is replaced.
- An invoice from before still downloads after the invoices pod is replaced.
- The smoke test passes.
- Your comparison table is in your repo.
