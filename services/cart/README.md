# cart

Holds each shopper's cart. Written in Python with FastAPI, and stores carts in Redis.

The cart only keeps product ids and quantities. Every time a cart is read, cart asks the catalog service for the current name, price and stock, so a price change shows up straight away. A product with too little stock comes back with `"available": false` instead of failing the whole cart.

The full list of routes and the cart shape are in [docs/api.md](../../docs/api.md#cart-python-fastapi-redis).

## What it needs

| Needs | Why |
|---|---|
| Python 3.15 | Runs the service |
| Redis 8 | Stores the carts |
| The catalog service | Prices and stock for every cart read |

Every shopper route needs a login token signed by the users service, so cart also needs the same `JWT_SECRET` as users. One internal route lets orders put a declined order's items back in the cart, and it needs the shared `INTERNAL_TOKEN` instead.

## Environment variables

| Variable | Required | Default | Example |
|---|---|---|---|
| `PORT` | no | `8002` | `8002` |
| `REDIS_URL` | yes | | `redis://localhost:6379/0` |
| `CATALOG_URL` | yes | | `http://localhost:3001` |
| `JWT_SECRET` | yes | | 32 or more random characters, the same value users uses |
| `INTERNAL_TOKEN` | yes | | A long random string, the same value every service uses |
| `LOG_LEVEL` | no | `info` | `debug` |

[.env.example](.env.example) has every variable with a dummy value.

## How data is stored

Each cart is one Redis hash.

```
cart:7  ->  { "MOB-1001": "2", "TV-2001": "1" }
```

The key is `cart:` plus the user id. It has no expiry. Only logged-in shoppers have a cart, so a cart stays until they check out or remove the items, even years later. An item that can no longer be bought stays too, marked out of stock or no longer sold. Redis keeps data in memory, so a Redis restart without persistence turned on loses every cart. That is why where Redis keeps its data matters for this service in [task 5](../../docs/practice/05-stateful-workloads.md).

## Run it locally

```bash
python3.15 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

set -a; source .env.example; set +a
python -m app
```

`python -m app` starts uvicorn on `PORT` and listens on every network interface. You can also start uvicorn yourself:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8002
```

The second command keeps uvicorn's own access log and log format. `python -m app` turns those off so every line is JSON.

Check it:

```bash
curl -s localhost:8002/health/ready
curl -s localhost:8002/api/cart -H "Authorization: Bearer $TOKEN"
```

## Run the tests

The tests use fakeredis and a fake catalog, so they need neither Redis nor catalog running.

```bash
pip install -r requirements-dev.txt
python -m pytest
```

## Health, metrics and logs

| Path | Answers |
|---|---|
| `GET /health/live` | 200 while the process runs |
| `GET /health/ready` | 200 when Redis answers a ping, 503 when it does not |
| `GET /metrics` | Prometheus metrics, including `http_requests_total`, `http_request_duration_seconds` and `cart_changes_total` |

Logs are one JSON object per line on stdout. On SIGTERM, uvicorn stops taking new requests and waits up to 20 seconds for the running ones.

## Files

| File | What it holds |
|---|---|
| `app/main.py` | Routes, error handling, request logs and metrics |
| `app/cart_store.py` | Reading and writing carts in Redis |
| `app/catalog.py` | The call to the catalog service |
| `app/auth.py` | Reading the user from the login token |
| `app/config.py` | Environment variables |
| `app/logging_setup.py` | JSON log lines |
| `app/__main__.py` | `python -m app` |
| `tests/` | pytest tests |
