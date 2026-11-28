# admin

The Octobazaar staff panel. It's a React app built with Vite, separate from the shop, so customers never download its code.

Staff can:

- see today's orders, today's revenue, parcels ready to ship and out for delivery, returns waiting for review, new customers and products running low
- add products, change price, MRP and stock, and hide or show a product
- filter orders by status, cancel a paid order with a refund, approve or reject a return, and give one delivered order more days to return
- work through shipments oldest first: ship with a courier, which creates a tracking number, then mark out for delivery and delivered
- set how many days customers have to return an order, 1 to 60, for orders delivered from then on
- search users and make one an admin, after a confirm step
- in a test environment, set one delivered order's return deadline to any time, see [Test tools](#test-tools)

Every page shows a strip at the top that says payments are not real.

## Logging in

Only accounts with the `admin` role get in. After the password, the users service emails a 6-digit code, and the panel asks for it. A customer account is turned away.

To make the first admin, run this in the users service:

```bash
php bin/create-admin.php --email=you@example.com --password=... --name="Your Name"
```

## Test tools

The order page has a "Set return deadline" panel for delivered orders. It moves that order's last day to return to any date and time, earlier or later, typed in India time. "Close window now" sets it to the current time after a confirm click. The customer gets an email either way, and the shop shows the new deadline or the closed message on its next load.

It exists to check what a customer sees when a window closes, without waiting days. The panel only shows when `GET /api/orders/admin/settings` answers `demoToolsEnabled: true`, which the orders service sets from its `DEMO_TOOLS_ENABLED` variable. Keep that variable off anywhere real customers shop. The orders service refuses the call when it is off, so hiding the panel is not the only guard.

## What it talks to

The browser only calls relative paths that start with `/api/`.

| Path prefix | Service | Used for |
|---|---|---|
| `/api/users` | users | login, the user list, sign-up numbers |
| `/api/catalog` | catalog | products and low stock |
| `/api/orders` | orders | orders, order actions, order numbers, the return window setting |
| `/api/shipping` | shipping | shipments, couriers, shipping numbers |

The dev proxy also forwards `/api/cart` and `/api/payments`, so one `.env` file works for both apps.

[docs/api.md](../../docs/api.md) lists every admin route.

## Run it on your machine

You need Node 26 or newer, and the users, catalog, orders and shipping services running.

```bash
npm install
cp .env.example .env    # only if a service runs somewhere other than localhost
npm run dev
```

Open http://localhost:5174.

To open it from another computer on your network, start it with `npm run dev -- --host`.

## Environment variables

These only matter for `npm run dev` and `npm run preview`.

| Variable | Default |
|---|---|
| `CATALOG_URL` | `http://localhost:3001` |
| `USERS_URL` | `http://localhost:8001` |
| `CART_URL` | `http://localhost:8002` |
| `ORDERS_URL` | `http://localhost:8003` |
| `PAYMENTS_URL` | `http://localhost:8004` |
| `SHIPPING_URL` | `http://localhost:8006` |

The built app reads no variables at all.

## Tests

```bash
npm test
```

The tests cover the helpers in `src/lib`, such as turning a typed price into paise, reading and writing India time for the deadline box, the product form and days checks, order and shipment status labels, the next step for a shipment and reading the login token. `vite.config.test.js` checks the dev server's test for a `..` segment in an address.

## Build for production

```bash
npm run build
```

This writes plain static files to `dist/`. Whatever serves them must:

1. Send requests that start with `/api/` to the matching service, with the path left as it is.
2. Return `dist/index.html` for every other path that is not a real file, so a reload on `/orders/42` still works.
3. Refuse a path with a `..` segment, such as `/api/cart/../../internal/carts/1/items`, because it matches `/api/cart` and still reaches the service's `/internal/` routes. The dev server answers such a path with 400.

A staff panel should not be open to the whole internet. Put it on its own host name and limit who can reach it.

## Folder layout

| Path | What is in it |
|---|---|
| `src/pages` | Dashboard, products, orders, order detail, shipments, users, settings and login |
| `src/components` | The page frame and small shared pieces |
| `src/lib` | API calls, login state, and the helpers that have tests |
| `src/styles.css` | All styles, with the admin-only part at the bottom |
