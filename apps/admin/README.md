# admin

The Octobazaar staff panel. It's a React app built with Vite, separate from the shop, so customers never download its code.

Staff can:

- see today's orders, today's revenue, parcels ready to ship and out for delivery, returns waiting for review, new customers and products running low
- add products, change price, MRP and stock, and hide or show a product
- filter orders by status, cancel a paid order with a refund, approve or reject a return, and give one delivered order more days to return
- work through shipments oldest first: ship with a courier, which creates a tracking number, then mark out for delivery and delivered
- set how many days customers have to return an order, 1 to 60, for orders delivered from then on
- read every review, filter by visible, hidden or number of stars, hide a review with a reason the customer sees, and show it again
- list every invoice and credit note, filter by kind, issue dates or order number, and download any PDF
- filter support tickets by status, with a count on each, and by topic, then open one to read the thread, see the customer and the linked order, reply, close or reopen it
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
| `/api/reviews` | reviews | reviews, hide and show again |
| `/api/invoices` | invoices | invoices and credit notes, PDF downloads |
| `/api/support` | support | the support inbox, ticket threads, replies, close and reopen |

The dev proxy also forwards `/api/cart` and `/api/payments`, so one `.env` file works for both apps.

[docs/api.md](../../docs/api.md) lists every admin route.

## Run it on your machine

You need Node 26 or newer, and the users, catalog, orders, shipping, reviews, invoices and support services running.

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
| `REVIEWS_URL` | `http://localhost:8007` |
| `INVOICES_URL` | `http://localhost:8008` |
| `SUPPORT_URL` | `http://localhost:8009` |

The built app reads no variables at all.

## Tests

```bash
npm test
```

The tests cover the helpers in `src/lib`, such as turning a typed price into paise, reading and writing India time for the deadline box, the product form with its ₹1 lowest price, the days check that refuses 2.5, the cancel and reject reason check, the line shown after a return deadline moves, order and shipment status labels, the next step for a shipment, the review filters and hide reason check, the invoice filters with a half typed date or one that does not exist such as 31/02, file sizes and PDF file names, the support filters, status counts, reply check and "3 hours ago" times, comparing page addresses and spotting a page past the last one, reading the page number and the order and shipment status from the address so a bad value such as `?status=nonsense` never reaches a service, taking such a value out of the address too so the address and the list agree, dates that never break over two lines, the deadline box check, the counter under the cancel and reject reason, a refused login token that opens the login page without showing an error first, for a PDF download as for any other request, and reading the login token. `vite.config.test.js` checks the dev server's test for a `..` segment in an address.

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
| `src/pages` | Dashboard, products, orders, order detail, shipments, reviews, invoices, support inbox, support ticket, users, settings and login |
| `src/components` | The page frame and small shared pieces |
| `src/lib` | API calls, login state, and the helpers that have tests |
| `src/styles.css` | All styles, with the admin-only part at the bottom. The menu always has a line of its own under the logo and the email, because nine links, the logo and the email do not fit on one line in the 1180 pixel wide page. Tables turn into one card per row on screens up to 960 pixels wide, because the Users and Invoices tables do not fit their panel below about 900. The order page puts its side boxes under the page up to 1100 pixels, where its return requests table would not fit beside them. A name, email, product name, subject or reason wraps inside its cell, even when it is one very long word, so it never makes a table wider than its panel or a card wider than the screen. Order numbers, invoice numbers, prices and dates stay on one line |
