# support

Help tickets for Octobazaar. A customer asks a question and staff answer it, back and forth, until the ticket is closed. Written in Ruby with Rails in API mode, served by Puma, and stores tickets in MySQL.

1. A customer with a verified email opens a ticket from the Help page of the shop, or from an order page with "Get help with this order". A ticket has a subject, a topic, an optional order and a first message.
2. When the customer links an order, support asks the orders service whether that order is theirs, with the customer's own login token. Someone else's order is refused.
3. Staff answer from the Support page of the admin panel. The customer gets an email for every staff reply and when the ticket is closed.
4. The customer replies on the ticket page. Either side can close the ticket. A customer reply opens a closed ticket again within 14 days.

The full API is in [docs/api.md](../../docs/api.md#support-ruby-rails-mysql). support uses no Kafka.

## What it needs

| Thing | Version | Why |
|---|---|---|
| Ruby | 4.0.10, pinned in `.ruby-version` | Runs the service |
| Bundler | 4, which comes with Ruby 4.0 | Installs the gems from `Gemfile.lock` |
| A C compiler, make, and the MySQL or MariaDB client headers | any | Builds the C parts of nine gems, mysql2 among them. Install only, not needed to run |
| The MariaDB or MySQL client library | Debian's `libmariadb3` was tested | mysql2 loads it to talk to MySQL |
| MySQL | 9.7 | Stores tickets and messages. Database `support` |
| orders | | Checks that a linked order belongs to the customer |
| notifications | | Sends the emails |

The main gems are Rails 8.1.4.1 (only `railties`, `actionpack` and `activerecord`), Puma 8.1.3 as the web server, mysql2 0.5.7 for MySQL, jwt 3.3.2 for login tokens and prometheus-client 5.0.0 for metrics. The tests also use WebMock 4.0.0. `Gemfile` pins each one to an exact version, and `Gemfile.lock` pins everything under them, for `x86_64-linux` and the other common platforms.

## How it builds

Ruby runs the code as it is, so there is no compile step for the service itself. Building means installing the gems:

```bash
bundle install
```

Bundler reads `Gemfile.lock` and installs exactly those versions. In the full `ruby:4.0` image, a clean install of the 50 gems the service needs took about 23 seconds and 74 MB, measured on 2026-11-29.

### Gems that compile C code

Nine of those gems build a C extension while they install: mysql2, puma, nio4r, bigdecimal, json, racc, erb, io-console and rbs. Bundler runs a C compiler for each one. So the machine or image stage that installs the gems needs `gcc` and `make`, which Debian's `build-essential` package brings. The full `ruby:4.0` image has them. The slim image does not. In `ruby:4.0-slim`, `bundle install` stops at the first of those gems with:

```
The compiler failed to generate an executable file. (RuntimeError)
You have to install development tools first.
```

mysql2 also needs the headers of a MySQL client library. Without them, its build stops with:

```
checking for -lmysqlclient... no
mysql client is missing. You may need to 'sudo apt-get install libmariadb-dev', ...
```

On Debian that package is `libmariadb-dev`. Debian ships the MariaDB client library, and mysql2 builds against it the same as against MySQL's own.

The compiled mysql2 still needs the client library when the service runs. Without it, the service stops at start with `libmariadb.so.3: cannot open shared object file`. Debian's package for it is `libmariadb3`. The compiler and the headers are needed only to install, not to run.

### MySQL 9.7 and caching_sha2_password

MySQL 9.7 logs users in with `caching_sha2_password` only. The MariaDB client library handles that through a plugin, a separate file in `/usr/lib/x86_64-linux-gnu/libmariadb3/plugin/`, not inside `libmariadb.so.3`. Two traps follow:

- Copying only `libmariadb.so.3` into a smaller image looks fine, but every login fails with `Plugin caching_sha2_password could not be loaded: ... caching_sha2_password.so: cannot open shared object file`. Install the `libmariadb3` package instead, which brings the library and its plugin folder.
- Advice for MySQL's own client often says to add `get_server_public_key: true` to the connection settings. With the MariaDB library, mysql2 then fails with `get-server-public-key is not available, you may need a newer MySQL client library`. Leave it out. The MariaDB library fetches the server's key by itself.

Both were tested against MySQL 9.7.4 on 2026-11-29, also right after `FLUSH PRIVILEGES`, which empties the server's cache of logins and forces the full password check.

### SECRET_KEY_BASE

Rails uses `SECRET_KEY_BASE` to sign and encrypt values. This API sets no cookies and signs nothing today, but Rails still asks for the key in production. The service has no encrypted credentials file, so the environment variable is the only place Rails reads it from. Without it, production refuses to start:

```
ArgumentError: Missing `secret_key_base` for 'production' environment
```

Make one with `openssl rand -hex 64`, keep it in a secret store, and give every copy of the service the same value. Development and test make their own, so they need no value.

### What was left out of Rails

`rails new` makes a full web app by default. This service was made with `--api --minimal`, and the Gemfile lists three parts of Rails instead of the `rails` gem, so these are not even installed:

| Left out | What it does | Why it is not needed |
|---|---|---|
| Action Mailer | Sends email | notifications sends every email |
| Action Cable | WebSockets | The pages ask again when they need fresh data |
| Active Storage | File uploads | Tickets are text only |
| Action Text, Action Mailbox | Rich text, incoming email | Not used |
| Active Job, Solid Queue, Solid Cache, Solid Cable | Background jobs, caches | Every request finishes its work before it answers |
| The asset pipeline, views, Hotwire | Pages, CSS and JavaScript | The shop and admin apps are separate React apps |
| Kamal and Thruster | Deploying, and a proxy in front of Puma | Deploying is left out of this repo on purpose |
| bootsnap | Faster start through a cache on disk | The service starts in about one second without it |

## Settings

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PORT` | no | `8009` | HTTP port |
| `RAILS_ENV` | yes, outside a laptop | `development` | `production` for a real deployment |
| `DB_HOST` | no | `127.0.0.1` | MySQL host |
| `DB_PORT` | no | `3306` | MySQL port |
| `DB_NAME` | no | `support` | Database name |
| `DB_USER` | no | `support` | MySQL user |
| `DB_PASSWORD` | yes | | MySQL password |
| `JWT_SECRET` | yes, to serve | | Same value as the users service, 32 characters or more. Checks customer and admin logins |
| `INTERNAL_TOKEN` | yes, to serve | | Sent to notifications in `X-Internal-Token` |
| `NOTIFICATIONS_URL` | yes, to serve | | For example `http://localhost:8005` |
| `ORDERS_URL` | yes, to serve | | For example `http://localhost:8003` |
| `SECRET_KEY_BASE` | yes, in production | | See [SECRET_KEY_BASE](#secret_key_base) |
| `RAILS_MAX_THREADS` | no | `3` | Puma threads, and MySQL connections, one per thread |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error`. `RAILS_LOG_LEVEL` works too and wins |

The database settings follow the users service, which uses the same MySQL. Rails also reads a `DATABASE_URL` such as `mysql2://support:secret@localhost:3306/support` when it is set, and it wins over the `DB_` variables.

The migrate command needs only the database settings, `RAILS_ENV` and, in production, `SECRET_KEY_BASE`. The server checks the rest when it starts and stops with a list of every missing one. `.env.example` has a full set. The service reads real environment variables only, so export them first.

## Run it on your machine

Create the database first, for example:

```sql
CREATE DATABASE support CHARACTER SET utf8mb4;
CREATE USER 'support'@'%' IDENTIFIED BY 'change-me';
GRANT ALL PRIVILEGES ON support.* TO 'support'@'%';
```

```bash
bundle install
set -a; source .env.example; set +a
bin/rails db:migrate                      # creates or updates the tables, then exits
bundle exec puma -C config/puma.rb        # serves the API
```

Check it:

```bash
curl -s localhost:8009/health/ready
curl -s localhost:8009/api/support/me/tickets -H "Authorization: Bearer $TOKEN"
```

To skip the test gems on a server, run `bundle config set without test` before `bundle install`. Bundler keeps that setting in `.bundle/config`.

## Commands

| Command | What it does |
|---|---|
| `bin/rails db:migrate` | Brings the tables up to date and exits. On an empty database Rails 8.1 loads `db/schema.rb` in one step, then runs only the migrations newer than it. Later it runs each new file in `db/migrate/` and records it in `schema_migrations`. Safe to run on every deploy |
| `bundle exec puma -C config/puma.rb` | Serves HTTP |

The server never migrates when it starts, so a Kubernetes Job can run the migration once per release. In production `db:migrate` writes one JSON line, such as `Migrating to CreateMessages`, for each migration it runs. Loading the schema into an empty database, and a run with nothing to do, write nothing. `VERBOSE=true` adds Rails' plain text steps for one run.

Keep `db/schema.rb` in git. Rails writes it after a migration in development or test, and loads it into the test database and into any empty database.

## Tests

The tests need a MySQL database of their own. They empty it and load `db/schema.rb` into it before they run, so never point them at the real one. Its name comes from `DB_TEST_NAME`, `support_test` by default, with the same `DB_HOST`, `DB_USER` and `DB_PASSWORD` as above. The user needs every right on that database, including `DROP` and `CREATE`.

```sql
CREATE DATABASE support_test CHARACTER SET utf8mb4;
GRANT ALL PRIVILEGES ON support_test.* TO 'support'@'%';
```

```bash
bin/rails test
```

A CI pipeline therefore needs a MySQL service next to the test job, such as a `mysql:9.7` container. The tests never call orders or notifications. WebMock answers those calls inside the test process.

The 58 tests cover the ticket checks, every status change including the 14-day reopen rule, the order check with orders answering yes, no, an error or nothing, the notifications call and its failure, login token checks including expiry, issuer and algorithm, the settings check at start, the JSON log line and its filters, and the HTTP answers including 400, 401, 403, 404, 405, 409, 413 and 503, health and metrics. Setting `CI=1` also loads every file once, which catches a file that fails to load.

## Endpoints

| Path | For |
|---|---|
| `/api/support/me/...` | A logged-in customer. Their tickets, one ticket with its thread, open, reply and close. Opening needs a verified email, like checkout |
| `/api/support/admin/...` | Admin login only. The inbox with filters, the counts per status, one ticket, reply, close and reopen |
| `/health/live`, `/health/ready` | Probes. Ready means MySQL answers `SELECT 1` within 2 seconds |
| `/metrics` | Prometheus |

| Metric | Meaning |
|---|---|
| `http_requests_total{method, route, status}` | HTTP requests |
| `http_request_duration_seconds{method, route}` | Request time |
| `support_tickets_opened_total{category}` | Tickets opened |
| `support_messages_total{from}` | Messages written by `customer` or `staff` |
| `support_tickets_closed_total{by}` | Tickets closed by `customer` or `staff` |
| `support_tickets_reopened_total{by}` | Closed tickets opened again by a `customer` reply or by `staff` |
| `support_order_checks_total{result}` | Order links checked with orders: `owned`, `not_owned` or `unavailable` |
| `support_emails_sent_total{kind}` | Emails notifications accepted, `STAFF_REPLY` or `CLOSED` |
| `support_emails_failed_total{kind}` | Emails that could not be handed to notifications |
| `process_*` | CPU, memory, open files and start time of the process |

Every metric carries `service="support"`.

Puma runs one process with `RAILS_MAX_THREADS` threads, and the counters live in that process's memory. Running Puma with several worker processes, through `WEB_CONCURRENCY` or a `workers` line, would split the counts between them, and each scrape would see only one share. Scale with more copies of the service instead.

## Logs

Every line on stdout is one JSON object with `service: support`, Puma's own start and stop lines included:

```json
{"time":"2026-11-29T10:15:00.123Z","level":"info","service":"support","message":"request","method":"POST","path":"/api/support/me/tickets","status":201,"durationMs":121}
```

The request line holds the method, the path, the status and the time taken. It never holds the query string, the body or a header. Health checks and scrapes are not logged. Rails' own "Started" and "Completed" lines are turned off.

Two more guards keep secrets out:

- Any field whose name contains `authorization`, `token`, `secret`, `passw`, `cookie` or `x-internal` is written as `[FILTERED]`, whoever logs it.
- `Bearer` followed by a token is replaced with `Bearer [FILTERED]` anywhere in a message, such as an error text from a library.

Rails' parameter filter in `config/initializers/filter_parameter_logging.rb` also hides those names, plus emails, in anything Rails itself would print.

## How a ticket moves

| Status | Means | Moves to |
|---|---|---|
| `OPEN` | Waiting for staff | `ANSWERED` on a staff reply, `CLOSED` on a close |
| `ANSWERED` | Staff replied, waiting for the customer | `OPEN` on a customer reply, `CLOSED` on a close |
| `CLOSED` | Done | `OPEN` on a customer reply within 14 days of the close, or when staff reopen it |

- A customer reply more than 14 days after the close gets 409 "This ticket closed more than 14 days ago. Open a new ticket instead". The shop then offers a new ticket. Fourteen days is long enough to report that the fix did not work, and short enough that an old thread does not come back to life months later.
- Staff can reopen any closed ticket, however old. Staff must reopen a closed ticket before they reply to it.
- A wrong status gets 409 with a plain message, such as "This ticket is already closed".

Each change runs inside a row lock on the ticket, so two replies at the same moment cannot both read the old status.

## When an email fails

A staff reply and a close are saved in MySQL first. Then support calls notifications, waiting up to 2 seconds to connect and 10 seconds for the answer. If that call fails, because notifications is down, the mail server refused, or the token is wrong:

- the reply or the close stays saved, and the API still answers with success,
- the error goes to the log as `support email failed`, with the kind and the ticket number,
- `support_emails_failed_total{kind}` goes up by one.

The customer still sees the reply on the ticket page, so a lost email costs a notice, never the answer. The service does not retry. Retrying would need a queue or an outbox table, as orders has for Kafka, and a missed reply email does not justify one here. An alert on `support_emails_failed_total` tells staff to check notifications.

The call happens while the staff member waits for the answer, so a slow mail server makes the reply button slow too, up to those 12 seconds.

## Shutting down

On SIGTERM Puma stops taking new connections and lets the running requests finish, for up to 15 seconds. [Puma's signal docs](https://github.com/puma/puma/blob/master/docs/signals.md) describe it. Then it exits with code 0. On the test machine the whole stop took about half a second, measured on 2026-11-29.

## Code layout

| Path | What is in it |
|---|---|
| `config.ru` | What Puma loads. It checks the settings, then starts Rails |
| `config/puma.rb` | Port, threads, the 15 second shutdown and Puma's JSON log lines |
| `config/application.rb` | The parts of Rails in use, the logger and the error answers |
| `config/routes.rb` | Every path |
| `config/database.yml` | MySQL settings from the environment |
| `app/models/ticket.rb` | The ticket checks, the status rules and its JSON shapes |
| `app/models/message.rb` | One message and its checks |
| `app/controllers/` | The customer routes, the staff routes, health, metrics and the 404 and 405 answers |
| `lib/support/login_token.rb` | Login token checks |
| `lib/support/orders_client.rb` | The order check with orders |
| `lib/support/notifications_client.rb` | The email call and its failure path |
| `lib/support/request_tracker.rb` | The request log line, the metrics per route and the 64 KB body limit |
| `lib/support/json_log_formatter.rb` | JSON log lines and their filters |
| `lib/support/metrics.rb` | Prometheus metrics |
| `lib/support/settings.rb` | Reading and checking the settings |
| `db/migrate/`, `db/schema.rb` | The tables |
| `test/` | The tests |
