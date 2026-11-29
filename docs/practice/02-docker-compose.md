# Task 2: the whole shop in Docker Compose

Write one `compose.yaml` that starts the data stores, Kafka, Mailpit and all twelve images from task 1.

In part 1 you get the shop running the plain way, with some steps done by hand. In part 2 you make one `docker compose up` on an empty machine give a working shop, with nothing done by hand.

## What you'll learn

- Start order, and why "the container started" is not the same as "the service is ready".
- One-off setup steps, such as creating tables, Kafka topics and the first admin.
- Passing shared secrets without writing them into the file.
- Named volumes, and what survives `docker compose down`, for the databases and for the invoice PDFs.

## Before you start

- Task 1.
- The "Running it" section of the [root README](../../README.md#running-it) lists the start order.
- Docker's pages on [Compose services](https://docs.docker.com/reference/compose-file/services/) and [start order](https://docs.docker.com/compose/how-tos/startup-order/).

## How to measure

**What these numbers mean.** A new teammate joins and needs the shop on their laptop. Or a CI pipeline needs the whole shop running to test against. Every step done by hand is a step someone forgets, and every crash at start makes people think something is broken. A good setup works from one command, every time.

You record three numbers, once after part 1 and once after part 2.

### 1. Steps done by hand

Start from nothing. This deletes the containers and the volumes, so all data is gone:

```bash
docker compose down --volumes
```

Then bring the shop up and count every command you type until the shop works, including the `docker compose up` itself. The shop works when the [product count](README.md#counting-products) prints 24 and you can log in to the admin panel.

### 2. Restarts while starting

When a service starts before its database is ready, it crashes and Docker starts it again. Count those restarts right after the shop works:

```bash
docker compose ps --all --format '{{.Name}} {{.Status}}'
for c in $(docker compose ps --all --quiet); do
  docker inspect --format '{{.Name}} {{.RestartCount}}' "$c"
done
```

The second command prints each container's name and how many times Docker restarted it. Add them up.

### 3. Time until the shop works

Measure from `docker compose up` to the first time the shop lists products. Run this from an empty start, with no steps by hand, so it only works in part 2:

```bash
docker compose down --volumes
start=$(date +%s)
docker compose up -d
until curl -fs <shop address>/api/catalog/products > /dev/null; do sleep 2; done
echo "ready after $(( $(date +%s) - start )) seconds"
```

`curl -f` fails until the page answers with a success code, so the loop waits until the shop can list products.

### Your results table

| Number | Part 1 | Part 2 |
|---|---|---|
| Steps done by hand | | |
| Restarts while starting | | |
| Seconds until the shop works | not measured | |

## Part 1, make it work

Write a `compose.yaml` with every container, its image, its settings and its ports. Then start it and do the setup by hand:

- `docker compose exec` to run each migration and seed command from the service READMEs.
- The Kafka command-line scripts to create the three topics.
- `php bin/create-admin.php --email=... --password=... --name=...` for the first admin.

Give the services `restart: on-failure`, so a service that started too early tries again.

<details>
<summary>Hint 1, what must exist before the services start</summary>

- Databases `catalog` in MongoDB, `users` and `support` in MySQL, and `orders`, `payments`, `shipping`, `reviews` and `invoices` in PostgreSQL, each with its own user.
- Kafka topics `order-events`, `payment-events` and `shipment-events`. No service creates them.
- Tables. users has `php bin/migrate.php`, payments, shipping, reviews and invoices each have a `migrate` command, support has `bin/rails db:migrate`, and orders runs Flyway when it starts.
- A folder for the invoice PDFs, at the path in `INVOICE_DIR`, writable by the user the invoices image runs as.
- Products, from `npm run seed` in catalog.
</details>

<details>
<summary>Hint 2, one front door</summary>

Expose only the web app, the admin app and the Mailpit page on your machine. The services talk to each other on the Compose network by service name, such as `http://catalog:3001`.
</details>

### Done when, part 1

- The shop works, and the smoke test passes with an admin login.
- The part 1 column of your results table is filled in.

## Part 2, make it better

Remove the steps done by hand, one at a time, and rerun the measurements after each change:

1. A `healthcheck` for every data store and Kafka, so Compose can tell when each one is ready.
2. `depends_on` with `condition: service_healthy`, so each service waits for its stores.
3. One-off setup containers for the topics, the migrations, the seed and the first admin. Services that need them use `condition: service_completed_successfully`.
4. Secrets in a `.env` file next to `compose.yaml`, with `.env` in `.gitignore` and an `.env.example` with fake values in git. That includes `SECRET_KEY_BASE` for support.
5. Named volumes for every data store, and one for the invoice PDFs.

<details>
<summary>Hint 3, why depends_on alone is not enough</summary>

`depends_on` alone only waits for the container to start. PostgreSQL takes a few seconds after that before it accepts connections. A health check that runs `pg_isready` tells Compose when it really is ready. The other stores have similar commands.
</details>

<details>
<summary>Hint 4, the first admin</summary>

`php bin/create-admin.php --email=... --password=... --name=...` is safe to run on every start. When the email already exists, it makes that user an admin and exits with code 0, so the setup container succeeds every time.

One catch. An existing user keeps their password. Changing the admin password in `.env` later does not change it in the database. Try it and see.
</details>

<details>
<summary>Hint 5, the invoice folder</summary>

invoices answers 503 on `/health/ready` until `INVOICE_DIR` exists and its user can write a file there. A new named volume copies the owner of the folder it is mounted on, when the image already has that folder. Check who owns the folder inside the running container, and compare it with the user the service runs as.

To see why the volume matters, try it once before you add the volume. Place an order, then remove the invoices container and start a new one. The order page still lists the invoice, but the download fails with "The PDF of ... is missing".
</details>

### Done when, part 2

- From `docker compose down --volumes`, one `docker compose up -d` gives a working shop, so the steps done by hand drop to one.
- No container restarts while starting.
- The smoke test passes:
  ```bash
  BASE_URL=<shop address> MAILPIT_URL=<mailpit address> \
  ADMIN_EMAIL=<admin email> ADMIN_PASSWORD='<admin password>' \
  scripts/smoke-test.sh
  ```
- After `docker compose down` without `--volumes` and `up` again, the orders you placed are still there, and their invoices still download.
- No secret value is in `compose.yaml` or anywhere else in git.
