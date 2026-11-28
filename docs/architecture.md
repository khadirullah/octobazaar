# Architecture

Nine services in seven languages. Each one owns its data, and no service reads another service's database. Services talk in two ways:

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

    catalog --- mongo[(MongoDB<br/>products)]
    users --- mysql[(MySQL<br/>users, addresses, OTPs)]
    cart --- redis[(Redis<br/>carts)]
    orders --- pgOrders[(PostgreSQL<br/>orders db)]
    payments --- pgPayments[(PostgreSQL<br/>payments db)]
    shipping --- pgShipping[(PostgreSQL<br/>shipping db)]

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
```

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
    paymentEvents -- "paid, failed, refunded" --> orders
    shipmentEvents -- "shipped, out for delivery, delivered" --> orders
```

## Summary

| Service | Language | Owns | Calls | Kafka |
|---|---|---|---|---|
| web | React | | catalog, users, cart, orders, payments | |
| admin | React | | catalog, users, orders, shipping | |
| catalog | TypeScript, Express | MongoDB | | reads `order-events` |
| users | PHP | MySQL | notifications | |
| cart | Python, FastAPI | Redis | catalog | |
| orders | Java, Spring Boot | PostgreSQL `orders` | users, cart, catalog | writes `order-events`, reads `payment-events` and `shipment-events` |
| payments | C#, .NET | PostgreSQL `payments` | notifications | reads `order-events`, writes `payment-events` |
| shipping | Go | PostgreSQL `shipping` | | reads `order-events`, writes `shipment-events` |
| notifications | Python | | SMTP server | reads `order-events` |

The three PostgreSQL databases can live on one server, each with its own user. The services must still never share a database.

## Protocols

Octobazaar uses no gRPC and no WebSocket. Every call between services is plain HTTP with JSON, and everything that can wait goes through Kafka.

```mermaid
flowchart LR
    browser([Browser]) -- "HTTP, REST, JSON<br/>Authorization: Bearer token" --> router[Router]
    router -- "HTTP, REST, JSON" --> services[catalog, users, cart,<br/>orders, payments, shipping]

    orders -- "HTTP, JSON<br/>/internal + X-Internal-Token" --> catalogInt[catalog, users]
    orders -- "HTTP, JSON<br/>user's token passed on" --> cartInt[cart]
    cartInt -- "HTTP, JSON" --> catalogPub[catalog]
    usersPay[users, payments] -- "HTTP, JSON<br/>/internal + X-Internal-Token" --> notifications

    producers[orders, payments,<br/>shipping] -- "Kafka protocol, TCP 9092<br/>JSON messages" --> kafka{{Kafka}}
    kafka -- "Kafka protocol, TCP 9092" --> consumers[orders, payments, catalog,<br/>shipping, notifications]

    catalogDb[catalog] -- "MongoDB wire, 27017" --> mongo[(MongoDB)]
    usersDb[users] -- "MySQL protocol, 3306" --> mysql[(MySQL)]
    cartDb[cart] -- "RESP, 6379" --> redis[(Redis)]
    pgUsers[orders, payments,<br/>shipping] -- "PostgreSQL wire, 5432" --> postgres[(PostgreSQL)]
    notifications -- "SMTP, 1025 or 587 STARTTLS" --> smtp[[Mail server]]
    prometheus([Prometheus]) -. "HTTP scrape, GET /metrics" .-> services
```

| Between | Protocol | Port | Format |
|---|---|---|---|
| Browser to services, through the router | HTTP, REST | 80 or 443 at the router | JSON. The login token rides in `Authorization: Bearer` |
| Service to service, when the caller needs an answer now | HTTP, REST | the service ports, 3001 to 8006 | JSON. `/internal/` paths also need `X-Internal-Token` |
| Services and Kafka | Kafka's binary protocol over TCP | 9092 | Each message value is a JSON string, the key is the order id |
| catalog and MongoDB | MongoDB wire protocol | 27017 | BSON |
| users and MySQL | MySQL client protocol | 3306 | SQL |
| orders, payments, shipping and PostgreSQL | PostgreSQL wire protocol | 5432 | SQL |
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
    end
```

A request after the window has closed gets 409 with the date it closed, and the shop hides the return button by then.

## What each design choice teaches on the DevOps side

| Choice | What you practise |
|---|---|
| Seven languages, six build tools | Multi-stage Dockerfiles for npm, Composer, pip, Maven, the dotnet CLI and Go, with a TypeScript compile step for catalog |
| A Go service with no cgo | A static binary that runs from a `scratch` or distroless image of a few MB |
| Five stateful stores | StatefulSets, persistent volumes, backups, what happens to data when a pod moves |
| Kafka between services | Topics, partitions, consumer groups, lag, what a consumer does after a restart |
| `/internal/` paths with a shared token | Network policies and keeping paths off the Ingress |
| Health and readiness on every service | Liveness and readiness probes, and how they differ |
| `/metrics` on every service but users | Prometheus scraping and dashboards per language |
| Migrations as separate commands | Kubernetes Jobs and init containers |
| SMTP settings in env vars | Secrets, and switching from Mailpit to Gmail or SES without a code change |
| A native Kafka library in catalog | Why a Node image built on Debian fails on Alpine |
