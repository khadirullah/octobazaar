# Task 6: database setup as Kubernetes Jobs

Every new version of a service can bring new tables or columns. Those changes, called migrations, must run before the new version starts. This task runs them, plus the sample products and the first admin, as part of the deploy.

In part 1 you run every step by hand with `kubectl exec`. In part 2 the deploy runs them on its own, in the right order.

## What you'll learn

- Jobs and init containers, and when to use which.
- Why a migration should run once per release, not once per pod.
- What happens when two copies of a migration run at the same time.

## Before you start

- Task 5.
- The Kubernetes page on [Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/).

## How to measure

**What these numbers mean.** In a company, a release that needs a database change often ships on a Friday afternoon, by someone who did not write the change. A step that lives only in someone's head gets skipped, and the new version starts against old tables and fails. A deploy should carry its own database steps.

You record these numbers, once after part 1 and once after part 2.

### 1. Commands typed for a fresh setup

Start from an empty namespace, so there are no tables, products or admin:

```bash
kubectl delete namespace <your namespace>
kubectl create namespace <your namespace>
```

Deploy everything, then count every command you type until the [product count](README.md#counting-products) prints 24 and the admin can log in.

### 2. Minutes until the smoke test passes

Note the time when you start the deploy:

```bash
date +%T
```

Note it again when the smoke test first passes. The difference is your number.

### 3. Changes made by a second deploy

Deploy the same release a second time. Then check that nothing changed in the data. The product count must still be 24, and there must still be one admin. A setup step that adds a second copy of something fails this check.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Commands typed for a fresh setup | | |
| Minutes until the smoke test passes | | |
| Data changed by a second deploy | | |

## Part 1, make it work

Deploy the services. Then run each setup step inside the right pod:

```bash
kubectl exec deploy/users -- php bin/migrate.php
```

The other steps are in the table in hint 1. Run them in an order that works.

<details>
<summary>Hint 1, the steps</summary>

| Service | Step |
|---|---|
| catalog | `npm run seed`, safe to run again. It only adds missing products |
| users | `php bin/migrate.php`, then `php bin/create-admin.php --email=... --password=... --name=...` |
| payments | `dotnet Octobazaar.Payments.dll migrate` |
| shipping | `shipping migrate` |
| reviews | `reviews migrate` |
| invoices | `java -jar invoices.jar migrate` |
| support | `bin/rails db:migrate`, with `RAILS_ENV=production` and the same `SECRET_KEY_BASE` as the service, or Rails refuses to start |
| orders | Flyway runs inside the service when it starts |

The exact paths depend on your images from task 1.

On an empty database, support's step loads `db/schema.rb` in one go and writes no log line for it. Check the `tickets` and `messages` tables in MySQL afterwards instead of the Job's log.
</details>

### Done when, part 1

- The shop works after your manual steps.
- The part 1 column of your results table is filled in.

## Part 2, make it better

1. **A Job for each step**, using the service's own image with a different command. You then build one image per service, not two.
2. **An order.** The Jobs finish before the services that need them start. Your deploy script or pipeline can wait for each one:
   ```bash
   kubectl wait --for=condition=complete job/<job name> --timeout=300s
   ```
3. **Steps that are safe to repeat**, so a second deploy changes nothing.

<details>
<summary>Hint 2, orders migrates itself</summary>

orders runs Flyway when it starts, so three replicas start three migrations at once. Flyway takes a lock in the database, so only one of them changes the tables while the others wait. Scale orders to three, delete its tables in a test namespace, and read the logs of all three pods.
</details>

<details>
<summary>Hint 3, Job or init container</summary>

An init container runs before every pod of a service, so with three replicas it runs three times. A Job runs once per deploy. Think about which one fits a migration, and which one fits a check like "wait until the database answers".
</details>

### Done when, part 2

- From an empty namespace, the deploy gives a working shop with no `kubectl exec`.
- A second deploy of the same release changes no data.
- You can explain in two sentences what stops two orders pods from changing the tables at the same moment.
