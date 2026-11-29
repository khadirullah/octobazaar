# Task 7: upgrade the databases to a new major version

Run the shop on older major versions of its databases, put real orders in them, then upgrade each database to the version the shop is tested on. No order, user or product may be lost.

| Database | Start on | Upgrade to |
|---|---|---|
| PostgreSQL | 18 | 19 |
| MySQL | 8.4 LTS | 9.7 LTS |
| MongoDB | 8.0 | 9.0 |

In part 1 you stop the shop, copy the data out and load it into the new version. In part 2 you upgrade with much less downtime.

## What you'll learn

- Taking a backup, and proving it restores, before you touch anything.
- The ways to move each database to a new major version, and the downtime each one costs.
- Which upgrade paths a database allows, and which it does not.
- Writing a rollback plan, and trying it before the real upgrade.

## Before you start

- Task 2 or task 5, so the shop runs with its own data.
- The upgrade docs for [PostgreSQL](https://www.postgresql.org/docs/current/pgupgrade.html), [MySQL](https://dev.mysql.com/doc/refman/9.7/en/upgrading.html) and [MongoDB](https://www.mongodb.com/docs/manual/release-notes/9.0-upgrade-standalone/).

## How to measure

**What these numbers mean.** Every database version reaches its end of support. After that date it gets no security fixes, so companies must upgrade, usually a few times a year across all their databases. Customers cannot shop while the database is down, so the business asks two questions before it allows the upgrade. How long will the shop be down? And can you go back if it goes wrong?

You record these numbers for each database, once after part 1 and once after part 2.

### 1. Rows before and after

Count first, so you can prove nothing went missing:

| Database | What to count |
|---|---|
| PostgreSQL `orders` | `orders`, `order_items`, `return_requests` |
| PostgreSQL `payments`, `shipping`, `reviews` and `invoices` | every table |
| MySQL `users` | `users`, `addresses` |
| MySQL `support` | `tickets`, `messages` |
| MongoDB `catalog` | `products` |

For example, in PostgreSQL:

```sql
SELECT count(*) FROM orders;
```

In MySQL, the same `SELECT count(*) FROM users;`. In MongoDB, from `mongosh`:

```javascript
db.products.countDocuments()
```

Count again after the upgrade. Every number must match.

### 2. Downtime

Start the [request watcher](README.md#the-request-watcher) before you begin, pointed at a page that needs the database you are upgrading:

| Database | Page for the watcher |
|---|---|
| MongoDB | `/api/catalog/products`, which needs no login |
| PostgreSQL | `/api/orders`, which needs a customer login token |
| MySQL | `/api/users/me`, which needs a customer login token. Run a second watcher on `/api/support/me/tickets` with the same token, because support keeps its tickets in the same MySQL server |

For the pages that need a login, get a token first and add it to the watcher's `curl` command with `-H "Authorization: Bearer $TOKEN"`:

```bash
TOKEN=$(curl -s -X POST <shop address>/api/users/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"<customer email>","password":"<customer password>"}' | jq -r .token)
```

Stop the watcher when the upgrade is done, and work out the downtime from `watch.log`.

### 3. Rollback time

Time how long it takes to get back to the old version with the data from before the upgrade, using your backup. Use `time` on each command, or note the clock time at the start and at the end.

### Your results table

| Database | Rows match | Part 1 downtime | Part 2 downtime | Rollback time |
|---|---|---|---|---|
| PostgreSQL | | | | |
| MySQL | | | | |
| MongoDB | | | | |

## Part 1, make it work

For each database:

1. Stop the services that use it.
2. Take a backup with the database's own dump tool: `pg_dump`, `mysqldump` or [`mongodump`](https://www.mongodb.com/docs/database-tools/mongodump/).
3. Start the new version with an empty data folder.
4. Load the backup into it.
5. Start the services again and run the smoke test.

Before the real upgrade, load the backup into a spare copy of the old version once, to prove the backup works. A backup that was never restored is only a hope.

<details>
<summary>Hint 1, a data folder per version</summary>

Do not point the new version at the old data folder. A new major version of PostgreSQL cannot read the old folder as it is, and you want the old folder untouched for a rollback. Also check where each image version keeps its data folder. It can change between major versions.
</details>

<details>
<summary>Hint 2, Redis and Kafka</summary>

Redis holds only carts. Decide whether losing carts during the upgrade is acceptable, and write down why. Kafka is out of scope for this task.
</details>

### Done when, part 1

- The rows match for every database.
- The smoke test passes on the new versions.
- Your part 1 downtime and rollback time are written down.

## Part 2, make it better

Repeat the upgrade from the old versions with a faster method for each database:

| Database | Faster method |
|---|---|
| PostgreSQL | `pg_upgrade` with `--link`, which keeps the data files where they are instead of copying them. Or logical replication into the new version while the shop runs, then a short switch |
| MySQL | An in-place upgrade. MySQL allows it from one long-term support release to the next |
| MongoDB | An in-place upgrade, keeping the data folder and starting the 9.0 server on it |

<details>
<summary>Hint 3, pg_upgrade in containers</summary>

`pg_upgrade` needs the programs of both versions on the same machine. The official images have one version each, so you need an image or a machine with both. With `--link`, the old cluster cannot be started again once the new one has started. Take the backup first.
</details>

<details>
<summary>Hint 4, MongoDB's compatibility setting</summary>

Check the feature compatibility version first. It must be `8.0` before a 9.0 server starts on the data. Raising it to `9.0` afterwards turns on new features but makes going back much harder, so wait until the shop has run well for a while.
</details>

<details>
<summary>Hint 5, MySQL</summary>

Read the upgrade paths page and run the upgrade checker in MySQL Shell before you switch the image. It lists problems the new version would refuse to start with.
</details>

### Done when, part 2

- The rows match for every database.
- Your table shows the part 1 and part 2 downtime side by side.
- You tried the rollback once, and it worked.
- You have a written note with the steps, so another person could do the next upgrade.
