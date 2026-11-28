# users

Sign up, login, profiles, saved addresses and admin accounts for Octobazaar. Written in PHP 8.5 with Composer, and it stores everything in MySQL.

It also signs the login token (a JWT) that every other service checks. The full list of routes is in [docs/api.md](../../docs/api.md#users-php-mysql).

## What it needs

- PHP 8.5 with the `pdo_mysql` extension. `composer install` stops with an error if the extension is missing.
- Composer 2.
- MySQL 9.7, the current long-term support release, with an empty database and a user that can create tables in it.
- The notifications service, to send the one-time codes (OTPs) by email.

It has no `/metrics` route. PHP starts fresh for every request, so it has nowhere to keep a counter between requests without an extra store such as APCu or Redis.

## Environment variables

| Variable | Example | What it is for |
|---|---|---|
| `PORT` | `8001` | Port for the local server command below. PHP itself does not read it |
| `DB_HOST` | `127.0.0.1` | MySQL host |
| `DB_PORT` | `3306` | MySQL port, 3306 when left out |
| `DB_NAME` | `users` | Database name |
| `DB_USER` | `users` | MySQL user |
| `DB_PASSWORD` | `change-me` | MySQL password |
| `JWT_SECRET` | 32 or more random characters | Signs login tokens. Must match the other services. A shorter secret fails every login |
| `INTERNAL_TOKEN` | random string | Checked on `/internal/` routes and sent to notifications |
| `NOTIFICATIONS_URL` | `http://localhost:8005` | Where the code emails go |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warning` or `error` |

`.env.example` lists them all. PHP does not read `.env` files by itself, so load it into your shell first.

## Run it on your machine

```bash
composer install
cp .env.example .env        # then edit the values
set -a; . ./.env; set +a    # export every line of .env
php bin/migrate.php
php -S 0.0.0.0:${PORT:-8001} -t public public/index.php
```

Check it:

```bash
curl http://localhost:8001/health/live
curl http://localhost:8001/health/ready
```

`php -S` is PHP's built-in server and handles one request at a time. It is fine on a laptop. A real deployment runs the same `public/` folder behind Apache or PHP-FPM.

With Apache, point the document root at `public/`, turn on `mod_rewrite` and allow `.htaccess` files. `public/.htaccess` sends every path to `index.php` and passes the `Authorization` header through, which Apache drops otherwise.

## Commands

| Command | What it does |
|---|---|
| `php bin/migrate.php` | Applies every file in `migrations/` that has not run yet and records it in `schema_migrations`. Safe to run on every deploy |
| `php bin/create-admin.php --email=admin@example.com --password=change-me-now --name="Shop Admin"` | Creates an admin with the email already confirmed, or promotes an existing user and keeps their password |

The shop has no admin until you run `create-admin.php` once.

## Run the tests

```bash
composer install
vendor/bin/phpunit
```

The tests cover input checks, the OTP rules, the token claims, the 401 answers for a missing or refused token, and the admin user search. They need no database server. The search test runs its query on an in-memory SQLite table, so PHP also needs the `pdo_sqlite` extension, which the official PHP images include.

## How the one-time codes work

- Sign-up sends a code to confirm the email. The account works straight away, but checkout needs a confirmed email.
- "Forgot password" sends a code to reset the password.
- An admin gets a code on every login, after the right password.

Each code has 6 digits and lasts 5 minutes. Five wrong tries kill it. A new code can be asked for once every 60 seconds and replaces the old one. The `otps` table stores an HMAC of the code made with `JWT_SECRET`, never the code itself.

If the sign-up email fails, the account is still created and the error goes to the log, so the user can ask for the code again. If an admin login code cannot be sent, login answers 502.

## Logs

Every line on stderr is one JSON object, such as:

```json
{"time":"2026-11-28T10:15:00Z","level":"info","service":"users","message":"request","method":"POST","path":"/api/users/login","status":200,"durationMs":84}
```

Health checks are not logged, so probes do not flood the log.

## Files

| Path | What it holds |
|---|---|
| `public/index.php` | The only entry point. Every request goes through it |
| `src/App.php` | Every route and the controller that handles it |
| `src/Controllers/` | One class per group of routes |
| `src/Otp/` | Code rules, storage and the call to notifications |
| `src/Users/` | Database access for users and addresses |
| `migrations/` | SQL files, applied in name order |
| `bin/` | Commands you run by hand or from a deploy job |
