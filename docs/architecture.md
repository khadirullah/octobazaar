# Architecture

Twelve services in ten languages. Each one owns its data, and no service reads another service's database. Services talk in two ways:

- HTTP, when the caller needs an answer right now. Checkout must know the stock was reserved before it saves an order.
- Kafka events, when the work can happen a moment later. The customer does not wait on screen for the confirmation email.

## Services and their data

Each service owns one store, and nothing else touches it.

```mermaid
flowchart TB
    shopper([Shopper]) --> web[web<br/>React]
    staff([Staff]) --> admin[admin<br/>React]

    web & admin --> router[Router<br/>/api/... by prefix]

    router --> catalog[catalog<br/>TypeScript + Express]
    router --> users[users<br/>PHP]
    router --> cart[cart<br/>Python FastAPI]
    router --> orders[orders<br/>Java Spring Boot]
    router --> payments[payments<br/>C# .NET]
    router --> shipping[shipping<br/>Go]
    router --> reviews[reviews<br/>Rust]
    router --> invoices[invoices<br/>Kotlin Ktor]
    router --> support[support<br/>Ruby Rails]

    catalog --- mongo[(MongoDB<br/>products)]
    users --- mysql[(MySQL<br/>users, addresses, OTPs)]
    cart --- redis[(Redis<br/>carts)]
    orders --- pgOrders[(PostgreSQL<br/>orders db)]
    payments --- pgPayments[(PostgreSQL<br/>payments db)]
    shipping --- pgShipping[(PostgreSQL<br/>shipping db)]
    reviews --- pgReviews[(PostgreSQL<br/>reviews db)]
    invoices --- pgInvoices[(PostgreSQL<br/>invoices db)]
    invoices --- pdfFolder[(Folder<br/>invoice PDFs)]
    support --- mysqlSupport[(MySQL<br/>support db)]

    notifications[notifications<br/>Python] --> smtp[[SMTP server<br/>Mailpit, Gmail or SES]]
```

notifications has no public path. Only other services call it.

## Calls between services

These are HTTP calls that need an answer right away.

```mermaid
flowchart LR
    cart[cart] -- "product prices and stock" --> catalog[catalog]
    orders[orders] -- "address" --> users[users]
    orders -- "read and empty the cart" --> cart
    orders -- "reserve and release stock" --> catalog
    users -- "sign-up, reset and admin OTP" --> notifications[notifications]
    payments[payments] -- "card OTP" --> notifications
    support[support] -- "is this order the customer's?" --> orders
    support -- "reply and closed emails" --> notifications
```

support passes on the customer's own login token when it asks orders, so orders answers exactly as it would answer the customer. It never needs a list of who bought what.

## Kafka

These are events, for work that can happen a moment later.

```mermaid
flowchart LR
    orders[orders] -- writes --> orderEvents{{order-events}}
    payments[payments] -- writes --> paymentEvents{{payment-events}}
    shipping[shipping] -- writes --> shipmentEvents{{shipment-events}}

    orderEvents -- "charge the card, refund" --> payments
    orderEvents -- "put stock back" --> catalog[catalog]
    orderEvents -- "open or cancel a shipment" --> shipping
    orderEvents -- "send order emails" --> notifications[notifications]
    orderEvents -- "who received what" --> reviews[reviews]
    orderEvents -- "paid and refunded, for the PDFs" --> invoices[invoices]
    paymentEvents -- "paid, failed, refunded" --> orders
    shipmentEvents -- "shipped, out for delivery, delivered" --> orders
```

## Summary

| Service | Language | Owns | Calls | Kafka |
|---|---|---|---|---|
| web | React | | catalog, users, cart, orders, payments, reviews, invoices, support | |
| admin | React | | catalog, users, orders, shipping, reviews, invoices, support | |
| catalog | TypeScript, Express | MongoDB | | reads `order-events` |
| users | PHP | MySQL | notifications | |
| cart | Python, FastAPI | Redis | catalog | |
| orders | Java, Spring Boot | PostgreSQL `orders` | users, cart, catalog | writes `order-events`, reads `payment-events` and `shipment-events` |
| payments | C#, .NET | PostgreSQL `payments` | notifications | reads `order-events`, writes `payment-events` |
| shipping | Go | PostgreSQL `shipping` | | reads `order-events`, writes `shipment-events` |
| reviews | Rust | PostgreSQL `reviews` | | reads `order-events` |
| invoices | Kotlin, Ktor | PostgreSQL `invoices` and a folder of PDFs | | reads `order-events` |
| support | Ruby, Rails | MySQL `support` | orders, notifications | |
| notifications | Python | | SMTP server | reads `order-events` |

The five PostgreSQL databases can live on one server, each with its own user. So can the two MySQL databases, `users` and `support`. The services must still never share a database.

invoices is the only service that writes files. Its PDFs live in the folder set by `INVOICE_DIR`, and only there, so that folder needs a volume that outlives the container, and a backup that takes it together with the database.

## Protocols

Octobazaar uses no gRPC and no WebSocket. Every call between services is plain HTTP with JSON, and everything that can wait goes through Kafka.

```mermaid
flowchart LR
    browser([Browser]) -- "HTTP, REST, JSON<br/>Authorization: Bearer token" --> router[Router]
    router -- "HTTP, REST, JSON" --> services[catalog, users, cart,<br/>orders, payments, shipping,<br/>reviews, invoices, support]

    orders -- "HTTP, JSON<br/>/internal + X-Internal-Token" --> catalogInt[catalog, users]
    orders -- "HTTP, JSON<br/>user's token passed on" --> cartInt[cart]
    cartInt -- "HTTP, JSON" --> catalogPub[catalog]
    usersPay[users, payments, support] -- "HTTP, JSON<br/>/internal + X-Internal-Token" --> notifications
    supportOrders[support] -- "HTTP, JSON<br/>customer's token passed on" --> ordersPub[orders]

    producers[orders, payments,<br/>shipping] -- "Kafka protocol, TCP 9092<br/>JSON messages" --> kafka{{Kafka}}
    kafka -- "Kafka protocol, TCP 9092" --> consumers[orders, payments, catalog,<br/>shipping, notifications, reviews,<br/>invoices]

    catalogDb[catalog] -- "MongoDB wire, 27017" --> mongo[(MongoDB)]
    usersDb[users, support] -- "MySQL protocol, 3306" --> mysql[(MySQL)]
    cartDb[cart] -- "RESP, 6379" --> redis[(Redis)]
    pgUsers[orders, payments,<br/>shipping, reviews, invoices] -- "PostgreSQL wire, 5432" --> postgres[(PostgreSQL)]
    invoicesFiles[invoices] -- "file system, a mounted volume" --> pdfFolder[(PDF folder)]
    notifications -- "SMTP, 1025 or 587 STARTTLS" --> smtp[[Mail server]]
    prometheus([Prometheus]) -. "HTTP scrape, GET /metrics" .-> services
```

| Between | Protocol | Port | Format |
|---|---|---|---|
| Browser to services, through the router | HTTP, REST | 80 or 443 at the router | JSON. The login token rides in `Authorization: Bearer` |
| Service to service, when the caller needs an answer now | HTTP, REST | the service ports, 3001 to 8009 | JSON. `/internal/` paths also need `X-Internal-Token` |
| Services and Kafka | Kafka's binary protocol over TCP | 9092 | Each message value is a JSON string, the key is the order id |
| catalog and MongoDB | MongoDB wire protocol | 27017 | BSON |
| users, support and MySQL | MySQL client protocol | 3306 | SQL. MySQL 9.7 logs users in with `caching_sha2_password` only |
| orders, payments, shipping, reviews, invoices and PostgreSQL | PostgreSQL wire protocol | 5432 | SQL |
| invoices and its PDF folder | The file system, on a mounted volume | none | PDF files |
| cart and Redis | RESP, the Redis protocol | 6379 | Redis commands |
| notifications and the mail server | SMTP | 1025 for Mailpit, 587 with STARTTLS for Gmail or SES | Email |
| Prometheus and every service except users | HTTP | each service port | Prometheus text format at `/metrics` |

The shop learns that an order was paid by asking orders every 2 seconds. That is polling, and it is why there is no WebSocket. Server-sent events or a WebSocket would push the change instead. That would mean one more long-lived connection for the router and load balancer to handle.

gRPC would fit the calls between services, such as orders reserving stock in catalog. It would need `.proto` files and generated code in each of the languages involved. HTTP with JSON keeps every call readable with `curl`, which helps while learning.

## Request routing

The browser only calls `/api/...` paths. One router in front sends each prefix to its service without changing the path. That router can be nginx, a Kubernetes Ingress or an AWS load balancer.

```mermaid
flowchart LR
    internet([Internet])
    router[Router<br/>nginx, Ingress or ALB]

    internet --> router
    router -- "/" --> web[web static files]
    router -- "/api/catalog/" --> catalog
    router -- "/api/users/" --> users
    router -- "/api/cart" --> cart
    router -- "/api/orders" --> orders
    router -- "/api/payments/" --> payments
    router -- "/api/shipping/" --> shipping
    router -- "/api/reviews/" --> reviews
    router -- "/api/invoices/" --> invoices
    router -- "/api/support/" --> support
    router -. "/internal/ never routed" .-x blocked[[blocked]]

    staffOnly([Staff only, for example your IP]) --> adminRouter[Admin router]
    adminRouter -- "/" --> admin[admin static files]
    adminRouter -- "/api/..." --> same[same service paths]
```

- `/internal/` paths are for calls between services. They carry `X-Internal-Token`, but the router must still never expose them.
- The router must refuse a path with a `..` segment, or clean it up before matching it. Otherwise `/api/cart/../../internal/carts/1/items` matches `/api/cart` and still reaches `/internal/`. The shop and admin dev servers answer such a path with 400.
- notifications has no public path at all.
- The admin app is a separate site. Real shops keep it off the public internet, for example behind an IP allow list or a VPN.

## Checkout

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant W as web
    participant P as payments
    participant N as notifications
    participant O as orders
    participant U as users
    participant CT as cart
    participant CA as catalog
    participant K as Kafka
    participant I as invoices

    C->>W: Enters card number, expiry, CVV
    W->>P: POST /api/payments/tokens
    alt OTP card
        P->>N: POST /internal/emails/otp
        N-->>C: Email with the card OTP
        C->>W: Types the OTP
        W->>P: POST /api/payments/tokens/{token}/verify-otp
    end
    P-->>W: token, ACTIVE, Visa, 4242

    W->>O: POST /api/orders {addressId, paymentToken}
    O->>U: GET /internal/users/{id}/addresses/{addressId}
    O->>CT: GET /api/cart
    O->>CA: POST /internal/stock/reserve
    CA-->>O: names and current prices
    O->>O: Save order as PENDING_PAYMENT
    O->>K: ORDER_CREATED on order-events
    O->>CT: DELETE /api/cart
    O-->>W: 201 order, PENDING_PAYMENT

    K->>P: ORDER_CREATED
    P->>P: Charge the token
    P->>K: PAYMENT_SUCCEEDED on payment-events
    K->>O: PAYMENT_SUCCEEDED
    O->>O: Order is PAID
    O->>K: ORDER_PAID
    K->>N: ORDER_PAID
    N-->>C: Order confirmation email
    K->>I: ORDER_PAID
    I->>I: Invoice PDF

    loop every 2 seconds
        W->>O: GET /api/orders/{id}
    end
    W-->>C: Shows "Paid"
```

When the card is declined, payments sends `PAYMENT_FAILED` instead. Orders marks the order `PAYMENT_FAILED` and sends `ORDER_CANCELLED`, which tells catalog to put the stock back and tells notifications to email the customer. Once that change is saved, orders also puts the items back in the cart through `POST /internal/carts/{userId}/items`, because checkout emptied it, so the customer can pay again with another card.

## Shipping and delivery

```mermaid
sequenceDiagram
    autonumber
    actor A as Admin
    participant S as shipping
    participant K as Kafka
    participant O as orders
    participant N as notifications
    actor C as Customer

    K->>S: ORDER_PAID
    S->>S: Open shipment, READY_TO_SHIP
    A->>S: Ship with a courier
    S->>S: SHIPPED, tracking number OBX...
    S->>K: SHIPMENT_SHIPPED on shipment-events
    K->>O: SHIPMENT_SHIPPED
    O->>K: ORDER_SHIPPED
    K->>N: ORDER_SHIPPED
    N-->>C: Email with courier and tracking number
    A->>S: Out for delivery
    S->>K: SHIPMENT_OUT_FOR_DELIVERY
    K->>O: SHIPMENT_OUT_FOR_DELIVERY
    O->>K: ORDER_OUT_FOR_DELIVERY
    K->>N: ORDER_OUT_FOR_DELIVERY
    N-->>C: Email, arriving today
    A->>S: Delivered
    S->>K: SHIPMENT_DELIVERED
    K->>O: SHIPMENT_DELIVERED
    O->>O: DELIVERED, last day to return = now + return window days
    O->>K: ORDER_DELIVERED
    K->>N: ORDER_DELIVERED
    N-->>C: Email with the last day to return
```

The return window comes from the admin Settings page, 7 days by default. Each order keeps the last day it got at delivery, so a later change to the setting does not move it. An admin can still give one order extra days, which sends the customer an email.

## Reviews

Only a customer who received a product can review it. The reviews service learns that from Kafka, so the shop never asks orders who bought what.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Admin
    participant W as web
    participant K as Kafka
    participant R as reviews

    K->>R: ORDER_DELIVERED on order-events
    R->>R: Record each product for this customer and order
    C->>W: Opens the delivered order
    W->>R: GET /api/reviews/me/reviewable
    R-->>W: Products not reviewed yet
    C->>W: Picks 4 stars, writes a title and a review
    W->>R: POST /api/reviews/me/reviews
    R-->>W: 201 review, VISIBLE
    W->>R: GET /api/reviews/summary?ids=... for product cards
    A->>R: POST /api/reviews/admin/reviews/{id}/hide {reason}
    R->>R: HIDDEN, out of the average and the product page
```

A delivery reaches the reviews service a moment after the order shows "Delivered". Until then the order page says reviews open soon, and checks again every 2 seconds for a few tries.

## Invoices

Every paid order gets a PDF invoice, and every refund a PDF credit note that cancels it. The invoices service makes both from the order snapshot in the Kafka event, so it never calls orders.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Admin
    participant W as web
    participant K as Kafka
    participant I as invoices
    participant F as PDF folder

    K->>I: ORDER_PAID on order-events
    I->>I: Next invoice number, INV-2026-000042
    I->>F: Write 2026/11/INV-2026-000042.pdf
    I->>I: Save number, path, size and SHA-256
    C->>W: Opens the order
    W->>I: GET /api/invoices/me/orders/{id}
    I-->>W: The invoice
    C->>W: Download invoice
    W->>I: GET /api/invoices/documents/INV-2026-000042/pdf
    I->>F: Read the file, check its SHA-256
    I-->>W: The PDF
    K->>I: ORDER_REFUNDED, after a cancel or a return
    I->>F: Write CN-2026-000007.pdf, naming INV-2026-000042
    A->>I: GET /api/invoices/admin/documents?orderId=42
```

The order page asks a moment after the order changes, so it may find nothing yet. It checks again every 2 seconds for a few tries, the same as the reviews section.

## Support tickets

A customer asks a question, staff answer, and each side can reply until the ticket is closed. support saves every change in MySQL first and emails second, so a failed email never loses a reply.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Admin
    participant W as web
    participant S as support
    participant O as orders
    participant N as notifications

    C->>W: Get help with this order
    W->>S: POST /api/support/me/tickets {subject, category, orderId, message}
    S->>O: GET /api/orders/{orderId}, with the customer's token
    O-->>S: 200, the order is theirs
    S->>S: Save the ticket, OPEN
    S-->>W: 201 ticket
    A->>S: POST /api/support/admin/tickets/{id}/messages {body}
    S->>S: Save the reply, ANSWERED
    S->>N: POST /internal/emails/support, STAFF_REPLY
    N-->>C: Email with the reply
    C->>W: Replies on the ticket page
    W->>S: POST /api/support/me/tickets/{id}/messages
    S->>S: OPEN again
    A->>S: POST /api/support/admin/tickets/{id}/close
    S->>S: CLOSED
    S->>N: POST /internal/emails/support, CLOSED
    N-->>C: Email, the ticket is closed
```

A customer reply within 14 days of the close opens the ticket again. After that the customer opens a new one. When orders cannot answer, no ticket is saved and the customer gets 503 and can try again. When notifications cannot answer, the reply or close stays saved, the error is logged, and `support_emails_failed_total` goes up.

## Cancel before shipping

A customer can cancel while the order is `PAID`, before it leaves the warehouse.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant O as orders
    participant K as Kafka
    participant CA as catalog
    participant S as shipping
    participant P as payments
    participant N as notifications
    participant I as invoices

    C->>O: POST /api/orders/{id}/cancel
    O->>O: CANCELLED, refund PENDING
    O->>K: ORDER_CANCELLED and REFUND_REQUESTED
    K->>CA: ORDER_CANCELLED
    CA->>CA: Put the stock back
    K->>S: ORDER_CANCELLED
    S->>S: Cancel the shipment
    K->>N: ORDER_CANCELLED
    N-->>C: Cancellation email
    K->>P: REFUND_REQUESTED
    P->>P: Record the refund
    P->>K: REFUND_SUCCEEDED
    K->>O: REFUND_SUCCEEDED
    O->>O: refund REFUNDED
    O->>K: ORDER_REFUNDED
    K->>N: ORDER_REFUNDED
    N-->>C: Refund email
    K->>I: ORDER_REFUNDED
    I->>I: Credit note for the invoice
```

## Return and refund

A customer can ask for a return any number of times while the order is `DELIVERED` and its return window is open. A rejection sends the order back to `DELIVERED`, so they can ask again. Only the end of the window stops returns.

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Admin
    participant O as orders
    participant K as Kafka
    participant CA as catalog
    participant P as payments
    participant N as notifications
    participant I as invoices

    C->>O: POST /api/orders/{id}/return {reason}
    O->>O: Window open? Then RETURN_REQUESTED
    O->>K: RETURN_REQUESTED
    K->>N: RETURN_REQUESTED
    N-->>C: Request received email

    alt Admin rejects
        A->>O: POST /api/orders/admin/orders/{id}/return/reject {reason}
        O->>O: Back to DELIVERED
        O->>K: RETURN_REJECTED
        K->>N: RETURN_REJECTED
        N-->>C: Rejection email, with the last day to ask again
    else Admin approves
        A->>O: POST /api/orders/admin/orders/{id}/return/approve
        O->>O: RETURNED, refund PENDING
        O->>K: RETURN_APPROVED and REFUND_REQUESTED
        K->>CA: RETURN_APPROVED
        CA->>CA: Put the stock back
        K->>N: RETURN_APPROVED
        N-->>C: Return approved email
        K->>P: REFUND_REQUESTED
        P->>K: REFUND_SUCCEEDED
        K->>O: REFUND_SUCCEEDED
        O->>O: refund REFUNDED
        O->>K: ORDER_REFUNDED
        K->>N: ORDER_REFUNDED
        N-->>C: Refund email
        K->>I: ORDER_REFUNDED
        I->>I: Credit note for the invoice
    end
```

A request after the window has closed gets 409 with the date it closed, and the shop hides the return button by then.

## What each design choice teaches on the DevOps side

| Choice | What you practise |
|---|---|
| Ten languages, nine build tools | Multi-stage Dockerfiles for npm, Composer, pip, Maven, the dotnet CLI, Go, cargo, Gradle and Bundler, with a TypeScript compile step for catalog |
| A Go service with no cgo | A static binary that runs from a `scratch` or distroless image of a few MB |
| A Rust service with librdkafka inside | A slow first compile, and caching the dependency build in its own layer so a code change rebuilds in seconds. A C library built with cmake in the build stage. A binary of about 10 MB in a slim final image |
| A Ruby on Rails service on MySQL | Gems that compile C code while they install, so the build stage needs a compiler and the MySQL client headers. The client library, with its `caching_sha2_password` plugin, kept in the final image without the compiler. `SECRET_KEY_BASE`, a secret only this service has, that stops production from starting when it is missing. Migrations as a separate `bin/rails db:migrate` step. A test suite that needs a real MySQL database in CI |
| Five stateful stores | StatefulSets, persistent volumes, backups, what happens to data when a pod moves |
| A Kotlin service built with Gradle that writes PDFs to a folder | The Gradle wrapper, which downloads Gradle itself on the first build. Caching the dependency download in its own layer. A fat jar, one jar with every library, on a JRE-only image. Memory limits for a JVM in a container. A service that writes files, so it needs a persistent volume, the right owner on it, a backup, and later a move to S3 |
| Kafka between services | Topics, partitions, consumer groups, lag, what a consumer does after a restart |
| `/internal/` paths with a shared token | Network policies and keeping paths off the Ingress |
| Health and readiness on every service | Liveness and readiness probes, and how they differ |
| `/metrics` on every service but users | Prometheus scraping and dashboards per language |
| Migrations as separate commands | Kubernetes Jobs and init containers |
| SMTP settings in env vars | Secrets, and switching from Mailpit to Gmail or SES without a code change |
| A native Kafka library in catalog | Why a Node image built on Debian fails on Alpine |
