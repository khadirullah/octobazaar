# invoices

Makes a PDF invoice for every paid order and a PDF credit note for every refund. Written in Kotlin with Ktor, built with Gradle, and keeps its records in PostgreSQL and its PDFs in a folder on disk.

1. When `ORDER_PAID` arrives on Kafka, invoices draws an invoice from the order in the event, with a number such as `INV-2026-000042`.
2. When `ORDER_REFUNDED` arrives, it draws a credit note such as `CN-2026-000007`. A credit note is the document that cancels the amount of an invoice. It names the invoice it cancels.
3. Each PDF goes into the folder set by `INVOICE_DIR`. PostgreSQL keeps one row per PDF with its number, order, customer, amount, file path, size and SHA-256.
4. Customers download their own PDFs from the order page and the account page of the shop. Staff list and download every PDF from the Invoices page of the admin panel.

Every PDF says it is a demo document and not a tax invoice. The seller is a made-up company with no tax number.

The full API is in [docs/api.md](../../docs/api.md#invoices-kotlin-postgresql) and the events in [docs/events.md](../../docs/events.md).

## What it needs

| Thing | Version | Why |
|---|---|---|
| A JDK | 25 | Builds and runs the service. Gradle itself needs no install, the wrapper downloads it |
| PostgreSQL | 19 | Stores the document rows, the number sequences and handled events. Database `invoices` |
| Kafka | 4.4 | Reads `order-events` |
| A writable folder | | Holds the PDFs. See [Where the PDFs go](#where-the-pdfs-go) |

The main libraries are Ktor for HTTP, kafka-clients for Kafka, Flyway for the tables, HikariCP and the PostgreSQL driver for the database, OpenPDF to draw the PDFs, jjwt for login tokens, kotlinx.serialization for JSON, Micrometer for metrics and Logback for logs. `gradle/libs.versions.toml` pins each one to an exact version. `gradle.lockfile` pins every library they pull in.

## How it builds

Gradle is the build tool. This folder holds the Gradle wrapper, which is `gradlew`, `gradlew.bat` and the `gradle/wrapper/` folder. Run `./gradlew` instead of an installed `gradle`. The wrapper reads `gradle/wrapper/gradle-wrapper.properties`, downloads that exact Gradle version once, checks its SHA-256, and keeps it under `~/.gradle`. Everyone gets the same Gradle, Gradle 9.9.3, whatever is installed on their machine.

The first build downloads Gradle, a 135 MB zip, and then every library and Gradle plugin, about 200 MB more. Both land in `~/.gradle`, or in the folder named by `GRADLE_USER_HOME`. Later builds reuse them. With that folder already filled, `./gradlew shadowJar` took 27 seconds in an `eclipse-temurin:25` container on the test machine, measured on 2026-11-29.

`build.gradle.kts` asks for a Java 25 toolchain. Gradle looks for an installed JDK 25 and stops with an error when it finds none. A JRE is not enough to build, because the build compiles code.

| Command | What it does |
|---|---|
| `./gradlew test` | Compiles the code and runs the tests |
| `./gradlew shadowJar` | Builds `build/libs/invoices.jar`, one jar with every library inside, often called a fat jar |
| `./gradlew dependencies --write-locks` | Rewrites `gradle.lockfile` after a version change in `gradle/libs.versions.toml` |

The fat jar was about 47 MB on 2026-11-29. Most of it is Kotlin itself, Ktor, and the compression libraries Kafka ships for every operating system. It runs with `java -jar` on a JRE 25, with no Gradle and no other files next to it.

Gradle starts a background process, the Gradle daemon, to make the next build faster. It keeps running after the build. `./gradlew --stop` ends it. On a small machine or a CI runner, `org.gradle.jvmargs=-Xmx768m` in `~/.gradle/gradle.properties` keeps its memory down.

## Settings

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PORT` | no | `8008` | HTTP port |
| `DB_URL` | yes | | A JDBC URL, for example `jdbc:postgresql://localhost:5432/invoices` |
| `DB_USER` | yes | | For example `invoices` |
| `DB_PASSWORD` | yes | | |
| `KAFKA_BROKERS` | yes, to serve | | Comma-separated, for example `localhost:9092` |
| `JWT_SECRET` | yes, to serve | | Same value as the users service, 32 characters or more. Checks customer and admin logins |
| `INVOICE_DIR` | yes, to serve | | The folder for the PDFs, for example `/data/invoices`. It must exist |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error` |

The database settings follow the orders service. The migrate command needs only `DB_URL`, `DB_USER` and `DB_PASSWORD`. `.env.example` has a full set. The service reads real environment variables only, so export them first.

The JVM sizes its heap from the memory it can see. When you cap the memory of the process, also set `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=50` or similar, or the JVM may plan for more memory than the cap allows. On the test machine the service used about 180 MB with a 300 MB cap and that setting, measured on 2026-11-29. The JVM then prints one plain line, `Picked up JAVA_TOOL_OPTIONS: ...`, before the JSON logs start.

## Where the PDFs go

Each PDF goes under `INVOICE_DIR` in a folder per year and month, such as `2026/11/INV-2026-000042.pdf`. PostgreSQL stores that path relative to the folder, so the folder can be mounted at any path. A PDF is about 28 KB.

The service never creates `INVOICE_DIR` itself, only the year and month folders inside it. A missing folder usually means a volume that was not mounted. Writing into the container's own disk instead would look fine until the next restart, and then every PDF would be gone.

The folder matters because the PDFs live only there. PostgreSQL holds the rows, not the files. So:

- A container or pod that writes to its own disk loses every PDF when it is replaced. The rows stay, and each download then fails with 500 and "The PDF of INV-2026-000042 is missing".
- The folder needs a persistent volume, owned by or writable for the user the service runs as.
- A backup must take the folder and the database together. One without the other leaves rows without files, or files without rows.
- Two copies of the service on two machines each see only their own folder, unless they share one volume or the files move to object storage such as S3.

`/health/ready` writes and deletes a small test file in the folder on every call. A missing, read-only or full folder makes the service not ready.

Every download reads the file again and checks its SHA-256 against the one saved when it was made. A changed file gets 500 and the metric `invoices_file_errors_total{problem="checksum"}`.

## Run it on your machine

Create the database and the folder first, for example:

```sql
CREATE USER invoices WITH PASSWORD 'change-me';
CREATE DATABASE invoices OWNER invoices;
```

```bash
mkdir -p invoice-files
set -a; source .env.example; set +a
./gradlew shadowJar
java -jar build/libs/invoices.jar migrate   # creates or updates the tables, then exits
java -jar build/libs/invoices.jar           # serves the API and reads order-events
```

The topic `order-events` must exist first. `./gradlew run --args=migrate` and `./gradlew run` work too, without building the jar.

Check it:

```bash
curl -s localhost:8008/health/ready
curl -s localhost:8008/api/invoices/me/documents -H "Authorization: Bearer $TOKEN"
```

## Commands

| Command | What it does |
|---|---|
| `java -jar invoices.jar migrate` | Runs every Flyway migration in `src/main/resources/db/migration` that has not run yet and records it in `flyway_schema_history`. Flyway takes a PostgreSQL lock first, so two copies started at once wait for each other. Safe to run on every deploy |
| `java -jar invoices.jar` | Serves HTTP and reads `order-events` as consumer group `invoices` |

Unlike orders, this service never migrates when it starts, so a Kubernetes Job can run the migration once per release.

Flyway logs a warning that PostgreSQL 19 is newer than the newest version it was tested with, which is 18. The migrations still run.

## Tests

```bash
./gradlew test
```

The tests need no database, Kafka or running server. They cover document numbers and the year in India time, money in rupees with Indian digit grouping and in words, reading order events, making an invoice and a credit note and skipping repeats, a database or folder failure, login token checks including expiry, issuer and algorithm, the HTTP answers including 400, 401, 403, 404, 405 and 500, health, metrics and the JSON log line. One test draws real PDFs and reads them back with OpenPDF's text extractor, to check the number, the items and the total in rupees.

## Endpoints

| Path | For |
|---|---|
| `/api/invoices/me/documents` | A logged-in customer. Their invoices and credit notes, newest first |
| `/api/invoices/me/orders/{orderId}` | A logged-in customer. The documents of one of their orders |
| `/api/invoices/documents/{number}/pdf` | The owner of the document, or staff. Downloads the PDF. Anyone else gets 404 |
| `/api/invoices/admin/...` | Admin login only. Every document with filters, and the download |
| `/health/live`, `/health/ready` | Probes. Ready means PostgreSQL answers within 2 seconds and `INVOICE_DIR` takes a new file |
| `/metrics` | Prometheus |

| Metric | Meaning |
|---|---|
| `http_requests_total{method, route, status}` | HTTP requests |
| `http_request_duration_seconds{method, route}` | Request time |
| `invoices_kafka_events_total{type, result}` | Order events read, by type and result: `applied`, `duplicate`, `ignored` or `invalid` |
| `invoices_documents_issued_total{kind}` | Invoices and credit notes made |
| `invoices_downloads_total{kind}` | PDFs downloaded |
| `invoices_file_errors_total{problem}` | Downloads that failed because the PDF was `missing` or its `checksum` changed |
| `invoices_dir_free_bytes` | Free space on the volume that holds `INVOICE_DIR`, -1 when it cannot be read |
| `jvm_*`, `process_*`, `system_*` | Heap, garbage collection, threads, CPU and open files of the JVM |

Every metric carries `service="invoices"`.

Logs are JSON lines on stdout with `service: invoices`. The request log holds the method, the path, the status and the time taken. It never holds the query string or a header, so a login token never reaches the logs.

## How order events are read

Only `ORDER_PAID` and `ORDER_REFUNDED` make documents. Every other order event counts as `ignored`.

Each event is applied once, and each order gets at most one invoice and one credit note. In one transaction, the service:

1. Saves the event's `eventId` in `processed_events`. A repeat of the same event stops here.
2. Checks that the order has no document of this kind yet. A second payment event for the same order stops here.
3. Takes the next number from the kind's sequence, draws the PDF and writes it to the folder.
4. Saves the document row.

The offset is committed after that transaction. If PostgreSQL or the folder fails, nothing is saved, the PDF just written is deleted, and the consumer retries the same event, waiting up to 30 seconds between tries. It never skips it. An event that can never work, such as one with no items, is logged and skipped.

A PostgreSQL sequence hands out a number even when the transaction that took it fails. So a failed try leaves a gap, such as `INV-2026-000041` followed by `INV-2026-000043`. Real tax invoices in India need numbers with no gaps. This demo accepts them. The sequence never restarts, so the year in the number only helps people read it.

The document date is the time the order was paid or refunded, from the event's `occurredAt`, in India time. An event that waited in Kafka still gets the right date.

A new consumer group starts at the oldest message in the topic. So when invoices starts for the first time, it makes documents for every payment and refund Kafka still keeps.

The shop asks for the documents of an order when the order page opens. The event takes a moment to arrive, so the page checks again every 2 seconds, up to 5 times, while a document is still missing.

## The PDF

The PDF is A4, drawn with OpenPDF. It has the seller block, bill-to and ship-to, the number and the dates, the order number, one line per item with quantity, unit price and amount, shipping, the total, the amount in words, "Prices include GST." and the demo line on top and at the foot of every page. A credit note also names the invoice it cancels and why, such as "Order returned, full refund".

The 14 fonts every PDF reader knows, such as Helvetica, have no rupee sign. So the jar carries Noto Sans Regular and Bold in `src/main/resources/fonts/`, under the SIL Open Font License in `OFL.txt` next to them, and each PDF embeds only the letters it uses. That shows amounts as ₹24,999.00, the same as the shop, and covers names with accents. The two font files take about 860 KB in the repo and 450 KB inside the jar.

## Shutting down

On SIGTERM the service stops taking requests and gives the running ones up to 15 seconds to finish. Then it stops the consumer after the event in hand and leaves the consumer group. Leaving tells Kafka to hand the partitions to another copy at once. A process killed without SIGTERM keeps its partitions until Kafka's session timeout, 45 seconds by default, runs out.

On the test machine the whole shutdown took under one second. The JVM exits with code 143 after SIGTERM, which is 128 plus 15, the number of SIGTERM. That is normal for Java.

## Code layout

| File | What is in it |
|---|---|
| `Main.kt` | The two commands and the shutdown order |
| `Config.kt` | Reading the settings |
| `Api.kt` | Routes, login checks, health, metrics and the request log |
| `Issuer.kt` | Turning an order event into a document, once |
| `Events.kt` | Reading order events |
| `Consumer.kt` | The Kafka consumer |
| `Store.kt` | PostgreSQL queries |
| `InvoiceFiles.kt` | Writing, reading and checking the PDF folder |
| `InvoicePdf.kt` | Drawing the PDF |
| `Documents.kt` | Document kinds, numbers and file paths |
| `Money.kt` | Rupees from paise, and the amount in words |
| `Auth.kt` | Login token checks |
| `Metrics.kt` | Prometheus metrics |
| `Logging.kt` | JSON log lines |
| `src/main/resources/db/migration` | The tables |
