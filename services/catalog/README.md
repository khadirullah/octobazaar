# catalog

Products, search and stock for Octobazaar. TypeScript and Express on Node.js, with MongoDB for storage.

It also reads `order-events` from Kafka and puts stock back when an order is cancelled or a return is approved.

## What it needs

| Thing | Version | Why |
|---|---|---|
| Node.js | 24 LTS | Runs the service. Not 26 yet, see below |
| TypeScript | 7.0 | Compiles `src/` into `dist/`. `npm ci` installs it as a dev dependency |
| MongoDB | 9.0 | Stores products and the Kafka events already handled |
| Kafka | 4.4 | Reads `order-events` |

The Kafka client, `@confluentinc/kafka-javascript`, wraps a native library called librdkafka. On install it downloads a prebuilt binary for the machine it runs on. Two things follow from that:

- npm 11 blocks install scripts unless the package is listed under `allowScripts` in `package.json`. It is listed. Without it, the service fails at start with a "could not load the binding" error.
- Install the packages on the same kind of system that runs the service. A binary downloaded on glibc Linux does not run on Alpine, which uses musl.
- The binary is built per Node.js version. Version 1.11.0 ships them up to Node.js 24. On Node.js 26, npm finds no binary and tries to compile librdkafka from C source, which fails without Python, make and a C++ compiler. That is why catalog stays on Node.js 24 while web and admin run on 26. Move it once a release ships a Node.js 26 binary.

## How it builds

The code in `src/` is TypeScript. `npm run build` compiles it into plain JavaScript in `dist/`, and production runs `dist/`. Two config files control it:

- `tsconfig.json` checks the types of everything, including the tests and the image script. It writes no files.
- `tsconfig.build.json` compiles only `src/` into `dist/`.

Imports in the code end in `.ts`. Node.js 24 runs TypeScript files directly by stripping the types out, so `npm run dev` and the tests run `src/` with no build. The compiler turns those imports into `.js` in `dist/`.

At run time the service needs `dist/`, `images/` and the packages under `dependencies`. TypeScript and the `@types` packages are only for the build, so `npm ci --omit=dev` leaves them out.

TypeScript 7 is a native program, not JavaScript. Like the Kafka client, npm downloads a binary for the machine it installs on.

## Settings

| Variable | Required | Default | Meaning |
|---|---|---|---|
| `PORT` | no | `3001` | HTTP port |
| `MONGO_URL` | yes | | For example `mongodb://catalog:secret@localhost:27017/catalog?authSource=admin` |
| `MONGO_DB` | no | `catalog` | Database name |
| `KAFKA_BROKERS` | yes | | Comma-separated, for example `localhost:9092` |
| `JWT_SECRET` | yes | | Same value as the users service. Checks admin logins |
| `INTERNAL_TOKEN` | yes | | Shared token for `/internal/` calls from orders |
| `IMAGE_BASE_URL` | no | `/api/catalog/images/` | Prefix for product image links. Point it at S3 or a CDN to serve images from there |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn` or `error` |

`.env.example` has a full set. The service reads real environment variables only, so export them or use a tool that loads the file.

## Run it on your machine

```bash
npm ci
npm run build     # compiles src/ into dist/
npm run seed      # creates indexes and loads 24 sample products
npm start         # runs dist/server.js
```

For development, `npm run dev` runs `src/` directly and restarts on every file change. No build is needed.

The seed only inserts products that are missing. Running it again never resets stock or prices an admin changed.

The topic `order-events` must exist before the service starts. See [docs/events.md](../../docs/events.md).

## Tests

```bash
npm test
```

It checks the types first, then runs the tests. The tests cover product and stock input checks, including the lowest price of 1 rupee, the search filter that needs every word of a search, and the 401 and 403 answers of the admin login check. They need no database.

## Endpoints

The full list is in [docs/api.md](../../docs/api.md). In short:

| Path | For |
|---|---|
| `/api/catalog/...` | Shoppers, no login |
| `/api/catalog/admin/...` | Admin login only |
| `/internal/stock/reserve`, `/internal/stock/release` | The orders service only, with `X-Internal-Token` |
| `/health/live`, `/health/ready` | Probes. Ready means MongoDB answers a ping |
| `/metrics` | Prometheus |

## Product images

`images/` holds one SVG per sample product and one default per category for products an admin adds. The service serves them at `/api/catalog/images/`. Each image link is built as `IMAGE_BASE_URL` plus the file name every time the service answers, so changing `IMAGE_BASE_URL` moves every product at once, including ones an admin added. [Practice task 14](../../docs/practice/14-images-on-s3-cloudfront.md) moves them to S3 and CloudFront. After changing `src/seed-data.ts`, redraw them with `npm run images`.

## How stock works

Checkout calls `/internal/stock/reserve`. Each product update only matches when enough stock is left, so two people buying the last unit at the same moment cannot both get it. If any item in the order is short, the items already taken go back and the call returns 409.

MongoDB transactions would need a replica set, so the service puts stock back by hand instead.

When `ORDER_CANCELLED` or `RETURN_APPROVED` arrives on Kafka, the stock goes back up. The event id is saved first in `processed_events`, so a repeated event changes nothing. MongoDB deletes those records after 30 days.
