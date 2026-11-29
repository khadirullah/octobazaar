# Octobazaar

An online shop for mobiles, TVs and fashion, split into nine services written in seven languages. It has sign up with email OTP, saved addresses, a cart, checkout with a fake card gateway, shipping with courier tracking, cancel and return with refunds, an email for every step, and a separate admin panel.

> [!WARNING]
> This is a demo shop. Payments are not real. The payment service accepts only the test cards listed below and refuses every other card number. Never enter a real card.

The repo holds the application code only. Building images, running the stack, Kubernetes, CI and AWS are left out on purpose, so they can be practised from scratch.

## Services

| Service | Language | Build tool | Data | Port | Job |
|---|---|---|---|---|---|
| [web](apps/web) | React | npm, Vite | | 5173 | The shop |
| [admin](apps/admin) | React | npm, Vite | | 5174 | Staff panel |
| [catalog](services/catalog) | TypeScript, Express | npm, tsc | MongoDB | 3001 | Products, search, stock |
| [users](services/users) | PHP | Composer | MySQL | 8001 | Sign up, login, OTP, addresses, roles |
| [cart](services/cart) | Python, FastAPI | pip | Redis | 8002 | Carts per shopper, kept until they check out or remove the items |
| [orders](services/orders) | Java, Spring Boot | Maven | PostgreSQL | 8003 | Checkout, order status, cancel, return |
| [payments](services/payments) | C#, .NET | dotnet CLI | PostgreSQL | 8004 | Fake card gateway, card OTP, refunds |
| [shipping](services/shipping) | Go | go | PostgreSQL | 8006 | Shipments, couriers, tracking numbers, delivery |
| [notifications](services/notifications) | Python | pip | | 8005 | OTP and order emails over SMTP |

Kafka carries the order, payment and shipment events between the services. Each folder has its own README with its settings, its commands and its tests.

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

More detail:

- [docs/architecture.md](docs/architecture.md) has the full diagram, request routing, and the checkout, cancel and return flows step by step.
- [docs/api.md](docs/api.md) lists every endpoint, request and response.
- [docs/events.md](docs/events.md) lists every Kafka event.

## What a customer can do

1. Browse mobiles, TVs and fashion, search, sort, and open a product.
2. Sign up, then enter the 6-digit code sent by email. Log in again later with the same email and password.
3. Save several addresses and pick a default.
4. Add to the cart. Prices and stock are checked again on every cart view.
5. Check out with a test card. One test card asks for an OTP by email first, like Indian card payments do.
6. Follow the order from paid to shipped to out for delivery to delivered, with the courier and tracking number, and an email at every step.
7. Cancel before it ships and get a refund, or return it before the return window closes. The order page counts down the days left and hides the return button once the window has passed.
8. Reset a forgotten password with an email code.

## What an admin can do

1. Log in with a password and an email code, every time.
2. See today's orders, today's revenue, new users and products that are running low.
3. Add products, change prices and stock, and hide a product without deleting it.
4. Work the Shipments page. Ship a parcel with a courier, mark it out for delivery, then delivered.
5. Cancel orders, approve or reject returns, and give one order extra days to return.
6. Set the return window for every order delivered from now on. It is 7 days by default.
7. List users and make another user an admin.

## Test cards

Any future expiry and any 3-digit CVV.

| Card number | Result |
|---|---|
| 4242 4242 4242 4242 | Paid |
| 5555 5555 5555 4444 | Paid, Mastercard |
| 4000 0027 6000 3184 | Asks for an OTP by email, then paid |
| 4000 0000 0000 0002 | Declined |
| 4000 0000 0000 9995 | Declined, not enough funds |
| 4000 0000 0000 0127 | Declined, wrong CVV |

## Email

The notifications service sends mail through any SMTP server. Changing provider means changing environment variables only.

| Option | Cost | Good for |
|---|---|---|
| [Mailpit](https://mailpit.axllent.org) | Free, runs next to the services | Everyday use. Nothing leaves your network, and its web page shows every email and code |
| Gmail SMTP with an app password | Free, about 500 emails a day | Real inboxes. Needs 2-step verification on the Google account |
| Amazon SES | About $0.10 per 1000 emails | Practice with AWS. In sandbox mode it only sends to addresses you verify |

Keep the SMTP password in a secret store, never in the repo.

## Running it

Start these first. The versions are the ones the last full test run used.

| Store | Notes |
|---|---|
| MongoDB 9.0 | Database `catalog` |
| MySQL 9.7, the current long-term support release | Database `users` |
| Redis 8 | For carts |
| PostgreSQL 19 | Databases `orders`, `payments` and `shipping`, each with its own user |
| Kafka 4.4 | Topics `order-events`, `payment-events` and `shipment-events` |
| Mailpit or another SMTP server | SMTP on 1025, web page on 8025 for Mailpit |

Then each service, in this order. Every service reads its settings from environment variables listed in its README and its `.env.example`.

1. **catalog**. Run `npm run build`, then `npm run seed` once to load 24 sample products, then start it.
2. **users**. Run `php bin/migrate.php`, then start it. Make the first admin with `php bin/create-admin.php`.
3. **notifications**, **cart**, **payments**, **shipping** and **orders**. Payments and shipping each have a `migrate` command. Orders runs its Flyway migrations when it starts.
4. **web** and **admin**. In development, Vite forwards `/api/...` to the services.

All services must share the same `JWT_SECRET` and `INTERNAL_TOKEN`.

## Checking a deployment

`scripts/smoke-test.sh` signs up a new customer, reads the OTP from Mailpit, buys with three different test cards, cancels, and checks stock, refunds and emails. It also checks that a declined card puts the item back in the cart. Given an admin login, it also ships, delivers and returns an order.

```bash
BASE_URL=http://localhost:5173 MAILPIT_URL=http://localhost:8025 \
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='...' \
scripts/smoke-test.sh
```

It needs bash, curl and jq, and stops at the first step that fails.

## Practice tasks

[docs/practice](docs/practice/README.md) has eighteen DevOps tasks built on this shop, in learning order. They start with a Dockerfile for every service and end with moving the whole shop from your own machines to AWS. Each task lists its goal, hints you can open one at a time, and checks that prove it works.

## Folder layout

```
apps/
  web/              shop, React
  admin/            staff panel, React
services/
  catalog/          TypeScript
  users/            PHP
  cart/             Python
  orders/           Java
  payments/         C#
  shipping/         Go
  notifications/    Python
docs/
  architecture.md
  api.md
  events.md
  practice/         eighteen DevOps tasks
scripts/
  smoke-test.sh
```

## Contributing

This repo is for practice only and does not accept pull requests, least of all DevOps work such as Dockerfiles or Kubernetes manifests. Fork it to practise. [CONTRIBUTING.md](CONTRIBUTING.md) explains why.

## Author and license

Khadirullah Mohammad, [khadirullah.com](https://khadirullah.com).

Released under the MIT license. See [LICENSE](LICENSE).
