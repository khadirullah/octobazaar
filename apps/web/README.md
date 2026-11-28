# web

The Octobazaar shop that customers use. It's a React app built with Vite.

Shoppers can:

- browse mobiles, TVs and fashion, search, sort and page through results
- sign up, verify their email with a 6-digit code, log in, and reset a forgotten password
- keep a cart on their account, which stays until they check out or remove the items
- save addresses and pick one at checkout
- pay with a test card, including one card that asks for a bank code by email
- follow each order from paid to shipped, out for delivery and delivered, with the courier and tracking number
- cancel an order before it ships, or return it until the last day shown on the order page, which the shop sets in its admin panel

Every page shows a strip at the top that says payments are not real.

## What it talks to

The browser only calls relative paths that start with `/api/`. It never calls a service by host name.

| Path prefix | Service |
|---|---|
| `/api/catalog` | catalog |
| `/api/users` | users |
| `/api/cart` | cart |
| `/api/orders` | orders |
| `/api/payments` | payments |

[docs/api.md](../../docs/api.md) lists every route the app uses.

## Run it on your machine

You need Node 26 or newer, and the five services above running.

```bash
npm install
cp .env.example .env    # only if a service runs somewhere other than localhost
npm run dev
```

Open http://localhost:5173.

To open it from another computer on your network, start it with `npm run dev -- --host`.

## Environment variables

These only matter for `npm run dev` and `npm run preview`. The dev server reads them and forwards each `/api/` prefix to the matching service.

| Variable | Default |
|---|---|
| `CATALOG_URL` | `http://localhost:3001` |
| `USERS_URL` | `http://localhost:8001` |
| `CART_URL` | `http://localhost:8002` |
| `ORDERS_URL` | `http://localhost:8003` |
| `PAYMENTS_URL` | `http://localhost:8004` |
| `SHIPPING_URL` | `http://localhost:8006` |

The built app reads no variables at all. The same build works on any host.

## Tests

```bash
npm test
```

The tests cover the small helpers in `src/lib`, such as money formatting, order status labels, the order timeline, the days left to return, form checks and reading the login token. `vite.config.test.js` checks the dev server's test for a `..` segment in an address.

## Build for production

```bash
npm run build
```

This writes plain static files to `dist/`. Any web server can serve them. Two things must sit in front of them:

1. Requests that start with `/api/` go to the matching service, with the path left as it is.
2. Every other path that is not a real file returns `dist/index.html`. The app does its own page routing, so a reload on `/orders/42` must still get `index.html`.

Paths that start with `/internal/` are for calls between services. Never route them from the internet. Refuse a path with a `..` segment too, such as `/api/cart/../../internal/carts/1/items`, because it matches `/api/cart` and still reaches `/internal/`. The dev server answers such a path with 400.

## Folder layout

| Path | What is in it |
|---|---|
| `src/pages` | One file per page, such as checkout or the order page |
| `src/components` | Pieces used on several pages, such as the header, address form and code form |
| `src/lib` | API calls, login state, the cart, and the helpers that have tests |
| `src/styles.css` | All styles, with the phone layout at the bottom |
