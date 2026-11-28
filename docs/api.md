# API contract

Every service follows this file. If code and this file disagree, the code has a bug.

## Shared rules

- Every response body is JSON. Every error looks like `{"error": "what went wrong"}`, with a fitting HTTP status.
- Money is a whole number of paise. ₹24,999.00 is `2499900`.
- Ids go over the wire as strings, even when the database stores a number. A user id looks like `"7"`.
- Times are ISO 8601 in UTC, such as `"2026-11-28T10:15:00Z"`.
- Every service answers `GET /health/live` (the process is up) and `GET /health/ready` (it can reach what it needs). Both return `{"status": "ok"}` with 200, or 503 when not ready.
- Every service except users answers `GET /metrics` in the Prometheus text format.
- Logs are one JSON object per line on stdout.
- Every service stops cleanly on SIGTERM.

## Routing

The browser only ever calls paths that start with `/api/`. Whatever sits in front of the services, such as nginx or a Kubernetes Ingress, routes by prefix and never rewrites the path.

| Path prefix | Service | Default port |
|---|---|---|
| `/api/catalog/` | catalog | 3001 |
| `/api/users/` | users | 8001 |
| `/api/cart` | cart | 8002 |
| `/api/orders` | orders | 8003 |
| `/api/payments/` | payments | 8004 |
| none | notifications | 8005 |
| `/api/shipping/` | shipping | 8006 |

Paths that start with `/internal/` are for calls between services only. Never route them from the internet. They also need the header `X-Internal-Token` set to the shared `INTERNAL_TOKEN`.

The shop app runs on port 5173 and the admin app on 5174 during development.

## Login token

The users service signs a JWT with HS256 and the shared secret `JWT_SECRET`, which must be at least 32 characters. Other services check the signature with the same secret and never call users to check a token.

Claims:

| Claim | Example | Meaning |
|---|---|---|
| `sub` | `"7"` | User id |
| `email` | `"demo.customer@example.com"` | |
| `name` | `"Demo Customer"` | |
| `role` | `"customer"` or `"admin"` | |
| `emailVerified` | `true` | False until the sign-up OTP is entered |
| `iss` | `"octobazaar-users"` | |
| `iat`, `exp` | | Valid for 24 hours |

The browser sends it as `Authorization: Bearer <token>`. Every service checks the signature, the HS256 algorithm, the issuer and the expiry, and refuses a token with no `exp`.

- No token, or `Bearer` with nothing after it, gets 401 `{"error": "Log in first"}`.
- A token that is sent but refused, because it is expired, signed with another secret or algorithm, changed, or has the wrong issuer, gets 401 `{"error": "Your login has expired or is not valid, log in again"}`.
- A valid token with the wrong role gets 403.

## Shared environment variables

| Variable | Used by | Example |
|---|---|---|
| `PORT` | all | see the table above |
| `JWT_SECRET` | users, catalog, cart, orders, payments, shipping | 32 or more random characters |
| `INTERNAL_TOKEN` | users, catalog, cart, orders, payments, notifications | random string |
| `KAFKA_BROKERS` | catalog, orders, payments, shipping, notifications | `localhost:9092` |
| `LOG_LEVEL` | all | `info` |
| `CATALOG_URL` | cart, orders | `http://localhost:3001` |
| `USERS_URL` | orders | `http://localhost:8001` |
| `CART_URL` | orders | `http://localhost:8002` |
| `NOTIFICATIONS_URL` | users, payments | `http://localhost:8005` |

Each service README lists its own database variables.

---

## catalog (TypeScript, Express, MongoDB)

Product:

```json
{
  "id": "MOB-1001",
  "name": "Zentro Nova 5G",
  "brand": "Zentro",
  "category": "mobiles",
  "description": "6.5 inch AMOLED, 128 GB",
  "highlights": ["8 GB RAM", "5000 mAh"],
  "pricePaise": 2499900,
  "mrpPaise": 2999900,
  "stock": 25,
  "active": true,
  "imageUrl": "/api/catalog/images/MOB-1001.svg",
  "createdAt": "...",
  "updatedAt": "..."
}
```

Categories are `mobiles`, `tvs` and `fashion`.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/catalog/categories` | anyone | | `[{id, name, productCount}]` |
| `GET /api/catalog/products?category=&q=&sort=newest\|price_asc\|price_desc&page=1&pageSize=12` | anyone | | `{items, page, pageSize, total, totalPages}`, active products only |
| `GET /api/catalog/products?ids=MOB-1001,TV-2001` | anyone | | `{items}`, including hidden products |
| `GET /api/catalog/products/{id}` | anyone | | product, 404 if missing or hidden |
| `GET /api/catalog/images/{file}` | anyone | | image file |
| `GET /api/catalog/admin/products?category=` | admin | | `{items}`, including hidden |
| `GET /api/catalog/admin/low-stock?threshold=5` | admin | | `{threshold, items}` |
| `POST /api/catalog/admin/products` | admin | `{id, name, brand, category, description, highlights, pricePaise, mrpPaise, stock, active}` | 201 product, 409 if the id exists |
| `PUT /api/catalog/admin/products/{id}` | admin | any editable field | product |
| `POST /internal/stock/reserve` | orders | `{items: [{productId, quantity}]}` | `{items: [{productId, name, quantity, unitPricePaise}]}`, or 409 `{error, productId}` |
| `POST /internal/stock/release` | orders | `{items: [{productId, quantity}]}` | `{released}` |

A search in `q` finds the products that contain every word, in any order, each word in the name, the brand or the description. Only its first 50 characters count. An unknown `category` gets 400.

A product's `pricePaise` must be at least 100, which is 1 rupee, on create and on every edit that sends a price.

Reserve takes stock for every item or for none. The prices it returns are the ones orders charges, never the prices from the cart.

Kafka: reads `order-events` as group `catalog`. On `ORDER_CANCELLED` and `RETURN_APPROVED` it puts the stock back.

## users (PHP, MySQL)

User: `{id, email, name, phone, role, emailVerified, createdAt}`

Address: `{id, label, fullName, phone, line1, line2, city, state, pincode, isDefault}`. `label` is free text such as "Home". `pincode` is 6 digits, `phone` is 10 digits.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /api/users/register` | anyone | `{name, email, password, phone}` | 201 `{token, user}`, sends a sign-up OTP; 409 if the email is taken |
| `POST /api/users/verify-email` | logged in | `{otp}` | `{token, user}`, the new token has `emailVerified: true` |
| `POST /api/users/verify-email/resend` | logged in | | `{message}`, 429 within 60 seconds of the last code |
| `POST /api/users/login` | anyone | `{email, password}` | customer: `{token, user}`. admin: `{otpRequired: true, message}` and an OTP email. 401 on a wrong email or password |
| `POST /api/users/login/verify-otp` | anyone | `{email, otp}` | `{token, user}`, for the admin second step |
| `POST /api/users/password/forgot` | anyone | `{email}` | `{message}`, always 200 so nobody can test which emails exist |
| `POST /api/users/password/reset` | anyone | `{email, otp, newPassword}` | `{message}` |
| `GET /api/users/me` | logged in | | user |
| `PUT /api/users/me` | logged in | `{name, phone}` | user |
| `POST /api/users/me/password` | logged in | `{currentPassword, newPassword}` | `{message}` |
| `GET /api/users/me/addresses` | logged in | | `[address]`, default first |
| `POST /api/users/me/addresses` | logged in | address without `id` | 201 address; the first address becomes the default |
| `PUT /api/users/me/addresses/{id}` | logged in | address fields | address |
| `DELETE /api/users/me/addresses/{id}` | logged in | | 204 |
| `POST /api/users/me/addresses/{id}/default` | logged in | | address |
| `GET /api/users/admin/users?q=&page=1&pageSize=20` | admin | | `{items, page, pageSize, total, totalPages}` |
| `GET /api/users/admin/stats` | admin | | `{totalCustomers, newCustomersToday}`, customers only, admins not counted |
| `POST /api/users/admin/users/{id}/make-admin` | admin | | user |
| `GET /internal/users/{userId}/addresses/{addressId}` | orders | | address, 404 if it is not that user's |

`q` on the admin users list finds part of a name, an email or a phone number, newest user first. A phone number may have spaces, dashes or brackets, and a leading `+91` or `0`, such as `+91 90000 00000`.

Passwords need at least 8 characters, and a password made only of spaces is refused.

OTP rules: 6 digits, valid for 5 minutes, 5 wrong tries and the code is dead, a new code at most every 60 seconds, stored as a hash. A new code replaces the old one for the same purpose. Purposes are `VERIFY_EMAIL`, `RESET_PASSWORD` and `ADMIN_LOGIN`.

Commands:

- `php bin/migrate.php` creates or updates the tables.
- `php bin/create-admin.php --email=... --password=... --name=...` creates an admin, or promotes an existing user, with the email already verified.

## cart (Python, FastAPI, Redis)

Every route needs a logged-in user. An unverified email is fine.

Cart:

```json
{
  "items": [
    {
      "productId": "MOB-1001",
      "name": "Zentro Nova 5G",
      "brand": "Zentro",
      "imageUrl": "/api/catalog/images/MOB-1001.svg",
      "unitPricePaise": 2499900,
      "mrpPaise": 2999900,
      "quantity": 2,
      "lineTotalPaise": 4999800,
      "stock": 25,
      "active": true,
      "available": true
    }
  ],
  "itemCount": 2,
  "subtotalPaise": 4999800
}
```

`active` is false when an admin hid the product, which means it is no longer sold. `available` is false when the product is hidden or has less stock than the quantity. Prices always come fresh from catalog when the cart is read.

| Method and path | Body | Returns |
|---|---|---|
| `GET /api/cart` | | cart |
| `PUT /api/cart/items/{productId}` | `{quantity}`, 0 to 10, 0 removes it | cart; 404 unknown product; 409 not enough stock |
| `DELETE /api/cart/items/{productId}` | | cart |
| `DELETE /api/cart` | | 204 |

Internal, called by orders with the `X-Internal-Token` header:

| Method and path | Body | Returns |
|---|---|---|
| `POST /internal/carts/{userId}/items` | `{items: [{productId, quantity}]}`, 1 to 50 items, each quantity 1 to 10 | 204. Adds to what the cart holds, never above 10 of one product. Stock is not checked, because the cart checks it when read. 401 with a wrong token |

Orders calls it when a card is declined, because checkout already emptied the cart.

Redis key `cart:{userId}` is a hash of product id to quantity. It has no expiry, so a cart stays until the shopper checks out or removes the items.

## orders (Java, Spring Boot, PostgreSQL)

Order:

```json
{
  "id": "42",
  "userId": "7",
  "customerEmail": "demo.customer@example.com",
  "customerName": "Demo Customer",
  "status": "PAID",
  "refundStatus": "NONE",
  "items": [
    { "productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900, "lineTotalPaise": 2499900 }
  ],
  "subtotalPaise": 2499900,
  "shippingPaise": 0,
  "gstIncludedPaise": 381341,
  "totalPaise": 2499900,
  "shippingAddress": { "fullName": "Demo Customer", "phone": "9000000000", "line1": "123 Demo Street", "line2": "", "city": "Demo City", "state": "Karnataka", "pincode": "123456" },
  "payment": { "paymentId": "pay_...", "cardBrand": "Visa", "cardLast4": "4242" },
  "failureReason": null,
  "cancelReason": null,
  "returnReason": null,
  "returnRejectionReason": null,
  "returnRequests": [
    { "id": "3", "reason": "Wrong size", "status": "REJECTED", "requestedAt": "...", "decidedAt": "...", "rejectionReason": "Tag removed" }
  ],
  "courier": null,
  "trackingNumber": null,
  "createdAt": "...", "paidAt": "...", "shippedAt": null, "outForDeliveryAt": null, "deliveredAt": null,
  "cancelledAt": null, "returnRequestedAt": null, "returnedAt": null, "refundedAt": null,
  "returnWindowEndsAt": null,
  "canCancel": true,
  "canReturn": false
}
```

`cancelledAt` is when the order ended early. That is a cancel by the customer or staff, or a failed payment, which also cancels the order and sends `ORDER_CANCELLED`. An order that is still `PENDING_PAYMENT`, or that went the normal way, has it as null.

Pricing: prices include 18% GST. `subtotalPaise` is the sum of the lines. Shipping is 4900 when the subtotal is under 49900, otherwise 0. `totalPaise` is subtotal plus shipping. `gstIncludedPaise` is `round(subtotal × 18 / 118)` and is shown for the invoice only.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /api/orders` | logged in, email verified | `{addressId, paymentToken}` | 201 order with status `PENDING_PAYMENT`. 403 if the email is not verified, 400 if the cart is empty or the address is wrong, 409 `{error, productId}` if out of stock |
| `GET /api/orders?page=1&pageSize=10` | logged in | | `{items, page, pageSize, total, totalPages}`, newest first, own orders only |
| `GET /api/orders/{id}` | logged in | | own order, 404 for anyone else's |
| `POST /api/orders/{id}/cancel` | logged in | `{reason}` | order. Only while `PAID` |
| `POST /api/orders/{id}/return` | logged in | `{reason}` | order. Only while `DELIVERED` and before `returnWindowEndsAt`; reason required. A rejected request does not block a new one |
| `GET /api/orders/admin/orders?status=&page=1&pageSize=20` | admin | | `{items, ...}` |
| `GET /api/orders/admin/orders/{id}` | admin | | order |
| `GET /api/orders/admin/stats` | admin | | `{ordersToday, revenueTodayPaise, ordersByStatus: {PAID: 3, ...}, pendingReturns}` |
| `POST /api/orders/admin/orders/{id}/cancel` | admin | `{reason}` | order, only from `PAID` |
| `POST /api/orders/admin/orders/{id}/return/approve` | admin | | order, only from `RETURN_REQUESTED` |
| `POST /api/orders/admin/orders/{id}/return/reject` | admin | `{reason}` | order, goes back to `DELIVERED` |
| `POST /api/orders/admin/orders/{id}/extend-return` | admin | `{days}`, 1 to 30 | order. Only while `DELIVERED`. Moves `returnWindowEndsAt` later by that many days, counted from the current end or from now, whichever is later, and publishes `RETURN_WINDOW_EXTENDED` |
| `POST /api/orders/admin/orders/{id}/return-deadline` | admin, test tool | `{returnWindowEndsAt}`, an ISO time | order. Only while `DELIVERED`, and only when `DEMO_TOOLS_ENABLED` is true, otherwise 404. Sets the last day to return to exactly that time, earlier or later. A time in the past closes the window at once. At most 365 days from now. Publishes `RETURN_WINDOW_CHANGED` |
| `GET /api/orders/admin/settings` | admin | | `{returnWindowDays, demoToolsEnabled}` |
| `PUT /api/orders/admin/settings` | admin | `{returnWindowDays}`, 1 to 60 | `{returnWindowDays, demoToolsEnabled}`. Applies to orders delivered from now on |

Shipping, out for delivery and delivered are no longer order actions. The shipping service owns them and tells orders through `shipment-events`.

`canReturn` is true while the order is `DELIVERED` and now is before `returnWindowEndsAt`. A customer can ask for a return as many times as they like inside the window. After a rejection the order goes back to `DELIVERED`, so they can ask again with a new reason. Only the window ends returns. `returnWindowEndsAt` is set when the order is delivered, from the `returnWindowDays` setting at that moment.

`returnRequests` lists every request on the order, oldest first. Each has `status` `PENDING`, `APPROVED` or `REJECTED`. `returnReason` and `returnRejectionReason` hold the latest request's reason and rejection reason.

A wrong status for an action gets 409 with a plain message, such as "Only paid orders can be cancelled".

"Today" in the stats means today in India time (Asia/Kolkata). `revenueTodayPaise` is the total of orders paid today that are not refunded.

Checkout steps, in order:

1. Read the address from users at `/internal/users/{userId}/addresses/{addressId}`.
2. Read the cart from cart at `GET /api/cart`, passing on the shopper's token.
3. Reserve stock in catalog. Use the names and prices catalog returns.
4. Save the order as `PENDING_PAYMENT` and its `ORDER_CREATED` event in the outbox table, in one transaction. If the save fails, release the stock and return the error.
5. Empty the cart with `DELETE /api/cart`. A failure here is logged, not returned.

The outbox relay sends `ORDER_CREATED` to Kafka a moment later. If Kafka is down, checkout still answers 201 and the order stays `PENDING_PAYMENT` until Kafka is back. See [How orders publishes](events.md#how-orders-publishes).

`DEMO_TOOLS_ENABLED` is an environment variable on orders, `false` by default. Turn it on only in a test environment. It lets staff move one order's return deadline to test what customers see when a window closes, without waiting days. `demoToolsEnabled` tells the admin app whether to show the tool.

Kafka: writes `order-events`, reads `payment-events` and `shipment-events` as group `orders`. See [events.md](events.md).

Migrations run with Flyway when the app starts.

## shipping (Go, PostgreSQL)

Owns everything between "paid" and "delivered". It has its own PostgreSQL database, `shipping`.

Shipment:

```json
{
  "id": "17",
  "orderId": "42",
  "userId": "7",
  "customerName": "Demo Customer",
  "customerEmail": "demo.customer@example.com",
  "status": "READY_TO_SHIP",
  "courier": null,
  "trackingNumber": null,
  "address": { "fullName": "Demo Customer", "phone": "9000000000", "line1": "123 Demo Street", "line2": "", "city": "Demo City", "state": "Karnataka", "pincode": "123456" },
  "items": [ { "productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1 } ],
  "createdAt": "...", "shippedAt": null, "outForDeliveryAt": null, "deliveredAt": null, "cancelledAt": null
}
```

Statuses, in order: `READY_TO_SHIP`, `SHIPPED`, `OUT_FOR_DELIVERY`, `DELIVERED`. `CANCELLED` is the only other one, and only a `READY_TO_SHIP` shipment can be cancelled.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/shipping/admin/shipments?status=&page=1&pageSize=20` | admin | | `{items, page, pageSize, total, totalPages}`, oldest first, so the warehouse works in order |
| `GET /api/shipping/admin/shipments/{id}` | admin | | shipment |
| `GET /api/shipping/admin/couriers` | admin | | `["Octo Express", "Bharat Parcel", "SwiftKart Logistics"]`, made-up couriers |
| `GET /api/shipping/admin/stats` | admin | | `{readyToShip, shipped, outForDelivery, deliveredToday}` |
| `POST /api/shipping/admin/shipments/{id}/ship` | admin | `{courier}`, one from the list | shipment with a new tracking number such as `OBX4821930576`. Only from `READY_TO_SHIP` |
| `POST /api/shipping/admin/shipments/{id}/out-for-delivery` | admin | | shipment. Only from `SHIPPED` |
| `POST /api/shipping/admin/shipments/{id}/deliver` | admin | | shipment. Only from `OUT_FOR_DELIVERY` |

A wrong status gets 409 with a plain message, such as "Only shipped parcels can go out for delivery".

Kafka:

- Reads `order-events` as group `shipping`. `ORDER_PAID` opens a `READY_TO_SHIP` shipment from the order's address and items, once per order. `ORDER_CANCELLED` cancels it while it is still `READY_TO_SHIP`.
- Writes `shipment-events` through an outbox table, in order, with an advisory lock so two replicas are safe.

Environment: `PORT`, `DB_URL` (a PostgreSQL URL such as `postgres://shipping:secret@localhost:5432/shipping?sslmode=disable`), `KAFKA_BROKERS`, `JWT_SECRET`, `LOG_LEVEL`.

Command: `shipping migrate` creates or updates the tables.

## payments (C#, .NET, PostgreSQL)

This is a fake payment gateway. It accepts only the test cards below and turns away every other card number, even a valid one, so nobody can type a real card into the demo.

| Card number | Brand | Result |
|---|---|---|
| 4242 4242 4242 4242 | Visa | Paid |
| 5555 5555 5555 4444 | Mastercard | Paid |
| 4000 0027 6000 3184 | Visa | Asks for an OTP by email, then paid |
| 4000 0000 0000 0002 | Visa | Declined: "Card declined" |
| 4000 0000 0000 9995 | Visa | Declined: "Not enough funds" |
| 4000 0000 0000 0127 | Visa | Declined: "Wrong CVV" |

Any expiry month and year in the future and any 3-digit CVV work. Spaces in the card number are fine.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/payments/test-cards` | anyone | | `[{number, brand, result}]`, for the checkout page |
| `POST /api/payments/tokens` | logged in | `{cardNumber, expMonth, expYear, cvv, nameOnCard}` | 201 `{token, status: "ACTIVE", cardBrand, cardLast4}` or 201 with `status: "OTP_REQUIRED"` and an OTP email. 400 for a bad number, expiry or CVV, or a card that is not a test card. 400 "Send the card details as JSON" when the body is missing or its content type is not JSON |
| `POST /api/payments/tokens/{token}/verify-otp` | logged in, owner | `{otp}` | `{token, status: "ACTIVE", cardBrand, cardLast4}`. 400 "Send the OTP as JSON" when the body is missing or its content type is not JSON |
| `POST /api/payments/tokens/{token}/resend-otp` | logged in, owner | | `{message}`, 429 within 60 seconds |

The card OTP follows the same rules as the users OTPs. A token can pay for one order only and expires 30 minutes after it was made. The database keeps the brand, the last 4 digits and the expiry, never the full number or the CVV.

Kafka: reads `order-events` as group `payments`.

- `ORDER_CREATED`: check the token belongs to `data.userId`, is `ACTIVE`, unused and not expired. Then mark it used, apply the card's result and publish `PAYMENT_SUCCEEDED` or `PAYMENT_FAILED`. A bad token fails with "Payment token is not valid", and one still waiting for its OTP fails with "Card OTP was not completed".
- `REFUND_REQUESTED`: record a refund of `data.totalPaise` for the order's payment, once only, and publish `REFUND_SUCCEEDED`.

Command: `dotnet Octobazaar.Payments.dll migrate` creates or updates the tables.

## notifications (Python, FastAPI)

Sends every email over SMTP. It has no database.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /internal/emails/otp` | users, payments | `{to, name, code, purpose, expiresInMinutes}` | 202 `{status: "sent"}`, or 502 if the mail server refused |

`purpose` is one of `VERIFY_EMAIL`, `RESET_PASSWORD`, `ADMIN_LOGIN`, `CARD_PAYMENT`. Each gets its own subject and wording.

Kafka: reads `order-events` as group `notifications` and emails the customer on every customer-facing order event: `ORDER_PAID`, `ORDER_CANCELLED` (wording differs when the reason is a failed payment), `ORDER_SHIPPED` (with the courier and tracking number), `ORDER_OUT_FOR_DELIVERY`, `ORDER_DELIVERED` (with the last day to return), `RETURN_WINDOW_EXTENDED`, `RETURN_WINDOW_CHANGED`, `RETURN_REQUESTED`, `RETURN_APPROVED`, `RETURN_REJECTED` and `ORDER_REFUNDED`.

Every email ends with a line saying this is a demo shop and no real money moved.

Environment: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_STARTTLS` (`true` or `false`), `MAIL_FROM`, `SHOP_URL` for links in emails.

## web and admin (React)

Two separate apps built with Vite. Both call only relative `/api/...` paths. In development, Vite forwards those paths to the services using `CATALOG_URL`, `USERS_URL`, `CART_URL`, `ORDERS_URL` and `PAYMENTS_URL`, which default to localhost and the ports above.

The admin app has a Shipments page that drives the shipping service (ship with a courier, out for delivery, delivered), and a Settings page for the return window. The order page in both apps shows the courier, the tracking number and the last day to return. Once that day passes, the shop hides the return button and says when the window closed.

Both show a strip at the top of every page: "Demo shop. Payments are not real. Never enter a real card."
