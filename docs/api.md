# API contract

Every service follows this file. If code and this file disagree, the code has a bug.

## Shared rules

- Every response body is JSON, except the PDF downloads of the invoices service. Every error looks like `{"error": "what went wrong"}`, with a fitting HTTP status.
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
| `/api/reviews/` | reviews | 8007 |
| `/api/invoices/` | invoices | 8008 |
| `/api/support/` | support | 8009 |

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
| `JWT_SECRET` | users, catalog, cart, orders, payments, shipping, reviews, invoices, support | 32 or more random characters |
| `INTERNAL_TOKEN` | users, catalog, cart, orders, payments, notifications, support | random string |
| `KAFKA_BROKERS` | catalog, orders, payments, shipping, reviews, invoices, notifications | `localhost:9092` |
| `LOG_LEVEL` | all | `info` |
| `CATALOG_URL` | cart, orders | `http://localhost:3001` |
| `USERS_URL` | orders | `http://localhost:8001` |
| `CART_URL` | orders | `http://localhost:8002` |
| `ORDERS_URL` | support | `http://localhost:8003` |
| `NOTIFICATIONS_URL` | users, payments, support | `http://localhost:8005` |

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

## reviews (Rust, PostgreSQL)

Star ratings and reviews. It has its own PostgreSQL database, `reviews`. Only a customer who received a product can review it, and only once. The service learns who received what from `ORDER_DELIVERED`.

Review, as the public sees it:

```json
{
  "id": "12",
  "productId": "MOB-1001",
  "authorName": "Demo C.",
  "rating": 4,
  "title": "Great value for the price",
  "text": "The battery lasts two days.",
  "verifiedPurchase": true,
  "createdAt": "...",
  "editedAt": null
}
```

`authorName` is the first name and the first letter of the last name, taken from the login token when the review was written. `verifiedPurchase` is always true, because only customers who received the product can write one. `editedAt` stays null until the author changes the review.

The author's own view adds `productName`, `orderId`, `status` and `hiddenReason`. The staff view adds `productName`, `orderId`, `userId`, the full `authorName`, `authorEmail`, `status`, `hiddenReason`, `hiddenAt` and `hiddenBy`. `status` is `VISIBLE` or `HIDDEN`.

Summary:

```json
{ "average": 4.3, "count": 12, "stars": { "5": 8, "4": 2, "3": 1, "2": 0, "1": 1 } }
```

Only visible reviews count. `average` is rounded to one decimal, half up, and is null while there are no reviews.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/reviews/products/{productId}?page=1&pageSize=10` | anyone | | `{productId, summary, items, page, pageSize, total, totalPages}`, visible reviews only, newest first. `pageSize` is 1 to 50 |
| `GET /api/reviews/summary?ids=MOB-1001,TV-2001` | anyone | | `{items: [{productId, average, count}]}`, one item per id in the order asked, up to 60 ids. For the stars on product cards |
| `GET /api/reviews/me/reviews` | logged in | | `{items}`, the customer's own reviews, newest first, hidden ones included |
| `GET /api/reviews/me/reviewable` | logged in | | `{items: [{productId, productName, orderId, deliveredAt}]}`, products delivered to the customer and not reviewed yet |
| `POST /api/reviews/me/reviews` | logged in, email verified | `{productId, rating, title, text}` | 201 own review. 403 if the email is not verified, 403 if the product was never delivered to this customer, 409 if they already reviewed it |
| `PUT /api/reviews/me/reviews/{id}` | logged in, email verified, author | `{rating, title, text}` | own review with `editedAt` set. 404 for anyone else's review |
| `DELETE /api/reviews/me/reviews/{id}` | logged in, author | | 204. The customer can then write a new review of that product |
| `GET /api/reviews/admin/reviews?status=&rating=&productId=&page=1&pageSize=20` | admin | | `{items, page, pageSize, total, totalPages}`, newest first. `status` is `VISIBLE` or `HIDDEN`, `rating` is 1 to 5 |
| `POST /api/reviews/admin/reviews/{id}/hide` | admin | `{reason}`, 3 to 200 characters | staff view. 409 "This review is already hidden" |
| `POST /api/reviews/admin/reviews/{id}/unhide` | admin | | staff view, with the reason cleared. 409 "This review is not hidden" |

The service checks every review it gets:

- `rating` is a whole number from 1 to 5.
- `title` is 3 to 80 characters on one line.
- `text` is 10 to 1000 characters and keeps its line breaks.

Spaces at the ends do not count. The service counts characters, not bytes, so "₹" counts as one. A wrong value gets 400 with a plain message, such as "title must be 3 to 80 characters". A body over 16 KB gets 413.

A hidden review stays hidden when its author edits it. Staff decide when it comes back.

Kafka: reads `order-events` as group `reviews`. `ORDER_DELIVERED` records each product of the order for `data.userId`, once per `eventId`. Every other type is ignored.

Environment: `PORT`, `DB_URL` (a PostgreSQL URL such as `postgres://reviews:secret@localhost:5432/reviews?sslmode=disable`), `KAFKA_BROKERS`, `JWT_SECRET`, `LOG_LEVEL`.

Command: `reviews migrate` creates or updates the tables.

## invoices (Kotlin, PostgreSQL)

Makes a PDF invoice when an order is paid and a PDF credit note when it is refunded. A credit note cancels the amount of an invoice. It has its own PostgreSQL database, `invoices`, for the records, and keeps the PDFs in the folder set by `INVOICE_DIR`.

Document, as the customer sees it:

```json
{
  "number": "INV-2026-000042",
  "kind": "INVOICE",
  "orderId": "42",
  "amountPaise": 2499900,
  "issuedAt": "2026-11-28T10:15:00Z",
  "invoiceNumber": null,
  "fileName": "INV-2026-000042.pdf",
  "sizeBytes": 27635,
  "sha256": "d3935112bd5a9f7bdb23929405046513719a6ccb69520cc6f1b604473e50d995",
  "downloadUrl": "/api/invoices/documents/INV-2026-000042/pdf"
}
```

`kind` is `INVOICE` or `CREDIT_NOTE`. A credit note has a number such as `CN-2026-000007`, and `invoiceNumber` names the invoice it cancels, or is null when that invoice is not on record. The year in the number is the year of issue in India. `issuedAt` is when the order was paid or refunded. `amountPaise` is the order total, because a refund always returns the whole order.

The staff view adds `userId`, `customerName`, `customerEmail` and `createdAt`, the time the service made the PDF, and its `downloadUrl` points at the admin path.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/invoices/me/documents?page=1&pageSize=20` | logged in | | `{items, page, pageSize, total, totalPages}`, the customer's own documents, newest first. `pageSize` is 1 to 50 |
| `GET /api/invoices/me/orders/{orderId}` | logged in | | `{orderId, items}`, the documents of one of the customer's orders, oldest first. Empty while the order has none yet, and also for someone else's order |
| `GET /api/invoices/documents/{number}/pdf` | owner or admin | | the PDF, with `Content-Disposition: attachment; filename="INV-2026-000042.pdf"`. 404 for anyone else and for a number that does not exist |
| `GET /api/invoices/admin/documents?kind=&from=&to=&orderId=&page=1&pageSize=20` | admin | | `{items, page, pageSize, total, totalPages}`, staff view, newest first |
| `GET /api/invoices/admin/documents/{number}/pdf` | admin | | the PDF, 404 if missing |

The staff filters:

- `kind` is `INVOICE` or `CREDIT_NOTE`.
- `from` and `to` are dates such as `2026-11-29`, in India time. Both days count.
- `orderId` is one order.

A wrong value gets 400 with a plain message, such as "kind must be INVOICE or CREDIT_NOTE".

A download reads the PDF from the folder and checks its SHA-256. When the file is gone, or no longer matches, the answer is 500 with a message such as "The PDF of INV-2026-000042 is missing".

Kafka: reads `order-events` as group `invoices`. `ORDER_PAID` makes the order's invoice and `ORDER_REFUNDED` its credit note, from the order snapshot in `data`. Each `eventId` is applied once, and each order gets at most one invoice and one credit note. Every other type is ignored.

Environment: `PORT`, `DB_URL` (a JDBC URL such as `jdbc:postgresql://localhost:5432/invoices`), `DB_USER`, `DB_PASSWORD`, `KAFKA_BROKERS`, `JWT_SECRET`, `INVOICE_DIR`, `LOG_LEVEL`.

Command: `java -jar invoices.jar migrate` creates or updates the tables.

## support (Ruby, Rails, MySQL)

Help tickets. A customer asks a question and staff answer it, back and forth, until the ticket is closed. It has its own MySQL database, `support`.

Ticket, as the customer sees it:

```json
{
  "id": "42",
  "subject": "Where is my parcel?",
  "category": "delivery",
  "orderId": "17",
  "status": "ANSWERED",
  "createdAt": "...",
  "lastMessageAt": "...",
  "lastMessageFrom": "staff",
  "closedAt": null,
  "closedBy": null,
  "reopenUntil": null,
  "canReply": true,
  "messageCount": 2,
  "messages": [
    { "id": "90", "from": "customer", "authorName": "Demo Customer", "body": "It has been five days.", "createdAt": "..." },
    { "id": "91", "from": "staff", "authorName": "Octobazaar support", "body": "It arrives tomorrow.", "createdAt": "..." }
  ]
}
```

`category` is `order`, `payment`, `delivery`, `return`, `account` or `other`. `orderId` is null when no order is linked. `from` is `customer` or `staff`. A customer sees every staff message signed "Octobazaar support". Lists leave out `messages`.

The staff view adds `userId`, `customerName` and `customerEmail`, both taken from the login token when the ticket was opened, and shows the real name of the staff member on each message, with `authorId`. It has no `reopenUntil` or `canReply`.

Statuses:

| Status | Means |
|---|---|
| `OPEN` | Waiting for staff |
| `ANSWERED` | Staff replied, waiting for the customer |
| `CLOSED` | Done. `closedBy` is `customer` or `staff` |

- A staff reply moves `OPEN` or `ANSWERED` to `ANSWERED`.
- A customer reply moves `ANSWERED` back to `OPEN`.
- A customer reply opens a `CLOSED` ticket again while now is before `reopenUntil`, 14 days after `closedAt`. After that it gets 409 "This ticket closed more than 14 days ago. Open a new ticket instead", and `canReply` is false.
- Staff can reopen any closed ticket, however old, and must reopen it before they reply.

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/support/me/tickets?status=&page=1&pageSize=10` | logged in | | `{items, page, pageSize, total, totalPages}`, own tickets only, newest activity first. `pageSize` is 1 to 50 |
| `GET /api/support/me/tickets/{id}` | logged in, owner | | ticket with its messages, oldest first. 404 for anyone else's |
| `POST /api/support/me/tickets` | logged in, email verified | `{subject, category, orderId, message}` | 201 ticket. 403 if the email is not verified. 400 if `orderId` is not one of the customer's orders. 503 if orders cannot answer |
| `POST /api/support/me/tickets/{id}/messages` | logged in, owner | `{body}` | 201 ticket. 409 after the 14 days |
| `POST /api/support/me/tickets/{id}/close` | logged in, owner | | ticket, and a `CLOSED` email. 409 "This ticket is already closed" |
| `GET /api/support/admin/tickets?status=&category=&page=1&pageSize=20` | admin | | `{items, page, pageSize, total, totalPages}`, staff view, newest activity first |
| `GET /api/support/admin/stats` | admin | | `{open, answered, closed, total}`, for the counts in the inbox |
| `GET /api/support/admin/tickets/{id}` | admin | | staff view with its messages |
| `POST /api/support/admin/tickets/{id}/messages` | admin | `{body}` | 201 staff view, and a `STAFF_REPLY` email. 409 "Reopen the ticket before you reply" |
| `POST /api/support/admin/tickets/{id}/close` | admin | | staff view, and a `CLOSED` email. 409 if already closed |
| `POST /api/support/admin/tickets/{id}/reopen` | admin | | staff view, now `OPEN`. 409 "This ticket is not closed" |

The service checks every ticket and message it gets:

- `subject` is 3 to 120 characters on one line.
- `category` is one of the six above.
- `orderId` is empty or an order number such as `42`.
- `message` and `body` are 2 to 4000 characters and keep their line breaks.

Spaces at the ends do not count. The service counts characters, not bytes. A wrong value gets 400 with a plain message, such as "subject must be 3 to 120 characters on one line". A body over 64 KB gets 413.

Linking an order: support calls `GET /api/orders/{orderId}` on orders, passing on the customer's own `Authorization` header, the same way orders reads the cart. A 200 for that order means it is theirs. A 404 means it is not, and the ticket is refused with 400 "Order 42 is not one of your orders". Any other answer gets 503 and no ticket is saved. So does no answer, when orders takes over 2 seconds to connect or 5 seconds to reply.

Emails: after a staff reply and after any close, support calls `POST /internal/emails/support` on notifications. The reply or close is saved first. A failed call is logged and counted in `support_emails_failed_total`, and the API still answers with success.

Environment: `PORT`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET`, `INTERNAL_TOKEN`, `NOTIFICATIONS_URL`, `ORDERS_URL`, `SECRET_KEY_BASE`, `RAILS_ENV`, `RAILS_MAX_THREADS`, `LOG_LEVEL`.

Command: `bin/rails db:migrate` creates or updates the tables.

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
| `POST /internal/emails/support` | support | `{to, name, ticketNumber, subject, kind, message, closedBy, reopenDays}` | 202 `{status: "sent"}`, or 502 if the mail server refused |

`purpose` is one of `VERIFY_EMAIL`, `RESET_PASSWORD`, `ADMIN_LOGIN`, `CARD_PAYMENT`. Each gets its own subject and wording.

For a support email, `kind` is `STAFF_REPLY` or `CLOSED`. `ticketNumber` is the ticket id, such as `"42"`. `STAFF_REPLY` needs `message`, the reply, which the email quotes. `CLOSED` takes `closedBy`, `customer` or `staff`, and `reopenDays`, 14 by default. Both link to the ticket at `SHOP_URL/help/tickets/{ticketNumber}`.

Kafka: reads `order-events` as group `notifications` and emails the customer on every customer-facing order event: `ORDER_PAID`, `ORDER_CANCELLED` (wording differs when the reason is a failed payment), `ORDER_SHIPPED` (with the courier and tracking number), `ORDER_OUT_FOR_DELIVERY`, `ORDER_DELIVERED` (with the last day to return), `RETURN_WINDOW_EXTENDED`, `RETURN_WINDOW_CHANGED`, `RETURN_REQUESTED`, `RETURN_APPROVED`, `RETURN_REJECTED` and `ORDER_REFUNDED`.

Every email ends with a line saying this is a demo shop and no real money moved.

Environment: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_STARTTLS` (`true` or `false`), `MAIL_FROM`, `SHOP_URL` for links in emails.

## web and admin (React)

Two separate apps built with Vite. Both call only relative `/api/...` paths. In development, Vite forwards those paths to the services using `CATALOG_URL`, `USERS_URL`, `CART_URL`, `ORDERS_URL`, `PAYMENTS_URL`, `SHIPPING_URL`, `REVIEWS_URL`, `INVOICES_URL` and `SUPPORT_URL`, which default to localhost and the ports above.

The admin app has a Shipments page that drives the shipping service (ship with a courier, out for delivery, delivered), and a Settings page for the return window. The order page in both apps shows the courier, the tracking number and the last day to return. Once that day passes, the shop hides the return button and says when the window closed.

The shop shows stars on product cards and a reviews section on each product page. A delivered order's page has a "Write a review" or "Edit your review" button for each item. The admin app has a Reviews page to filter reviews, hide one with a reason and show it again.

A paid order's page in the shop has a "Download invoice" button, and a refunded one also "Download credit note". The account page lists every invoice and credit note of the customer. The admin app has an Invoices page with filters and a download button on each row.

The shop has a Help page, linked from the header and the footer, with the customer's tickets, a form to ask a question and a page per ticket with the thread and a reply box. Each order page has "Get help with this order", which opens the form with that order picked. The admin app has a Support page with the inbox, counts per status and a filter by topic, and a page per ticket with the thread, the customer, the order, a reply box, close and reopen.

Both show a strip at the top of every page: "Demo shop. Payments are not real. Never enter a real card."
