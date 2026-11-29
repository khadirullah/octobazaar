# Task 17: move the shop from your own machines to AWS

Run the whole shop on machines you control, such as local VMs or a kubeadm cluster, and fill it with real orders. Then move it to AWS without losing an order.

In part 1 you move everything in one stop: close the shop, copy the data, open on AWS. In part 2 you keep AWS in sync while the old shop runs, so the shop closes only for a short switch.

## What you'll learn

- Taking stock of what runs where before a move.
- Moving data with a dump and restore, and with AWS Database Migration Service.
- Planning a switch-over with a downtime window, a change of address and a way back.
- Measuring the downtime instead of guessing it.

## Before you start

- Task 2 or task 5 on your machines, and task 16 for the AWS side.
- [AWS Database Migration Service](https://docs.aws.amazon.com/dms/latest/userguide/Welcome.html), its pages on [ongoing replication](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Task.CDC.html) and [PostgreSQL as a source](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Source.PostgreSQL.html), plus [RDS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html), [MSK](https://docs.aws.amazon.com/msk/latest/developerguide/what-is-msk.html) and [ElastiCache](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/WhatIs.html).

## How to measure

**What these numbers mean.** Many companies still run on their own servers, in an office or a data centre, and move to the cloud one system at a time. The business agrees to a downtime window in advance, often at night, and a move that runs past it costs real sales. Before anyone agrees, they ask how long the shop will be closed, whether any order can be lost, and how fast you can go back if something fails.

You record these numbers, once after part 1 and once after part 2.

### 1. Downtime

Start the [request watcher](README.md#the-request-watcher) against the shop's public address before you begin, and stop it after the shop works on AWS. Point it at `/api/orders` with a customer login token, as in [task 7](07-database-upgrades.md#2-downtime), so it fails whenever orders or its database cannot answer.

### 2. Orders before and after

Before the move, count the orders and note the newest one:

```sql
SELECT count(*), max(id) FROM orders;
```

Run the same query on the AWS database afterwards. Both numbers must match, and the newest order must show its correct status and refund in the shop.

### 3. Time to go back

Practise the way back once, before the real move. Time it from "we decide to go back" to "the old shop works again", using the [request watcher](README.md#the-request-watcher) or the clock.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Downtime | | |
| Orders match before and after | | |
| Time to go back | | |

## Part 1, make it work

Move everything in one window:

1. Lower the time to live of the shop's DNS record a day before, so the change of address spreads fast.
2. Show a maintenance page, so customers see a message instead of errors.
3. Stop the services, so nothing writes to the databases.
4. Dump each database, load it into AWS, and check the counts.
5. Point the services at the AWS databases and Kafka, and start them on AWS.
6. Change the DNS record to AWS, and run the smoke test.

<details>
<summary>Hint 1, decide per store</summary>

| Store | Holds | A question to answer |
|---|---|---|
| PostgreSQL | orders, payments, shipments, reviews, invoice records | Which RDS version can take it? |
| MySQL | users, addresses and support tickets | The same question |
| MongoDB | products | Keep MongoDB in the cluster, or move to a managed option that supports what catalog uses? |
| Redis | carts only | Is losing carts at the switch acceptable? |
| Kafka | events in flight | How do you make sure no event is left behind? |
| The invoice folder | one PDF per invoice and credit note | Where do the files live on AWS, and how do you prove every copy matches the checksum in PostgreSQL? |
</details>

<details>
<summary>Hint 2, Kafka</summary>

Consumer positions do not move to a new Kafka cluster with a plain switch. One safe order of steps:

1. Stop new orders.
2. Let `orders_outbox_pending_events` and `shipping_outbox_pending_events` reach zero.
3. Wait until every consumer group shows a lag of zero.
4. Point the services at the new brokers.

The new topics then start empty, and nothing is lost.
</details>

### Done when, part 1

- The orders match before and after.
- The smoke test passes on AWS.
- Your part 1 downtime and time to go back are written down.

## Part 2, make it better

Repeat the move from a fresh copy of the old shop, this time with the databases kept in sync:

1. **A full copy, then ongoing changes.** A Database Migration Service task with full load and ongoing replication copies the data, then keeps applying every new change while the old shop still takes orders.
2. **A short switch.** Show the maintenance page, wait until the replication has caught up, drain Kafka as in hint 2, point the services at AWS, and change the DNS record.
3. **The way back kept ready.** The old system stays untouched until the new one has run well for a while.

<details>
<summary>Hint 3, PostgreSQL as a source</summary>

Ongoing replication reads PostgreSQL's write-ahead log, so the source needs `wal_level` set to `logical` and a user with replication rights. Read the PostgreSQL source page before you start, because changing `wal_level` needs a restart.
</details>

<details>
<summary>Hint 4, orders placed on AWS</summary>

Decide in advance what happens to orders placed on AWS if you have to go back. Write the decision in your runbook.
</details>

### Done when, part 2

- The orders match before and after.
- Your table shows the part 1 and part 2 downtime side by side.
- You practised the way back once.
- You have a written runbook another person could follow.
