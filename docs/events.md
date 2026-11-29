# Kafka events

Octobazaar uses three Kafka topics. Create all three before you start the services.

| Topic | Written by | Key | Read by |
|---|---|---|---|
| `order-events` | orders | order id | payments, catalog, shipping, notifications, reviews, invoices |
| `payment-events` | payments | order id | orders |
| `shipment-events` | shipping | order id | orders |

The key is the order id, so every event for one order lands on the same partition and stays in order.

## Envelope

Every message is one JSON object with the same outer shape.

```json
{
  "eventId": "6f1c0c8e-3b0a-4a39-9b55-6d2f0f6a0c11",
  "type": "ORDER_PAID",
  "occurredAt": "2026-11-28T10:15:00Z",
  "orderId": 42,
  "data": { }
}
```

`eventId` is unique per event. Kafka can deliver the same message twice, for example after a consumer restarts before it commits its offset. Every consumer stores the `eventId` values it has handled and skips repeats.

## order-events

`data` is a snapshot of the order at the moment of the event.

```json
{
  "orderId": 42,
  "userId": "7",
  "customerEmail": "demo.customer@example.com",
  "customerName": "Demo",
  "status": "PAID",
  "totalPaise": 2499900,
  "paymentToken": "tok_...",
  "reason": null,
  "items": [
    { "productId": "MOB-1001", "name": "Zentro Nova 5G", "quantity": 1, "unitPricePaise": 2499900 }
  ],
  "shippingAddress": { "fullName": "Demo Customer", "phone": "9000000000", "line1": "123 Demo Street", "line2": "", "city": "Demo City", "state": "Karnataka", "pincode": "123456" },
  "courier": "Octo Express",
  "trackingNumber": "OBX4821930576",
  "returnWindowEndsAt": "2026-12-05T10:15:00Z"
}
```

`courier`, `trackingNumber` and `returnWindowEndsAt` are null until they are known.

| Type | When | Who acts on it |
|---|---|---|
| `ORDER_CREATED` | Checkout saved the order as `PENDING_PAYMENT` | payments charges the card |
| `ORDER_PAID` | payments said the charge worked | shipping opens a shipment, notifications sends the confirmation, invoices makes the invoice |
| `ORDER_CANCELLED` | The customer or an admin cancelled, or the payment failed | catalog puts the stock back, shipping cancels a shipment not yet sent, notifications emails |
| `ORDER_SHIPPED` | shipping said the parcel left with the courier | notifications emails the courier and tracking number |
| `ORDER_OUT_FOR_DELIVERY` | shipping said the parcel is on the way today | notifications emails |
| `ORDER_DELIVERED` | shipping said the parcel was delivered | notifications emails, with the last day to return. reviews lets the customer review each product in `items` |
| `RETURN_WINDOW_EXTENDED` | An admin gave one order more days to return | notifications emails the new last day |
| `RETURN_WINDOW_CHANGED` | An admin set one order's last day with the test tool | notifications emails the new last day, or that the window has closed when it is in the past |
| `RETURN_REQUESTED` | The customer asked to return it | notifications emails |
| `RETURN_APPROVED` | An admin approved the return | catalog puts the stock back, notifications emails |
| `RETURN_REJECTED` | An admin rejected the return | notifications emails the reason, and while the window is open, the last day to ask again |
| `REFUND_REQUESTED` | A paid order was cancelled or returned | payments records the refund |
| `ORDER_REFUNDED` | payments said the refund worked | notifications emails, invoices makes the credit note |

## payment-events

| Type | `data` | Who acts on it |
|---|---|---|
| `PAYMENT_SUCCEEDED` | `paymentId`, `amountPaise`, `cardBrand`, `cardLast4` | orders marks the order `PAID` |
| `PAYMENT_FAILED` | `reason` | orders marks the order `PAYMENT_FAILED` with the time in `cancelledAt` |
| `REFUND_SUCCEEDED` | `refundId`, `amountPaise` | orders marks the refund done |

## shipment-events

| Type | `data` | Who acts on it |
|---|---|---|
| `SHIPMENT_SHIPPED` | `shipmentId`, `courier`, `trackingNumber` | orders marks the order `SHIPPED` |
| `SHIPMENT_OUT_FOR_DELIVERY` | `shipmentId` | orders marks the order `OUT_FOR_DELIVERY` |
| `SHIPMENT_DELIVERED` | `shipmentId` | orders marks the order `DELIVERED` and sets its last day to return |

shipping writes these through its own outbox table, the same way orders does. See [How orders publishes](#how-orders-publishes).

## Order status

```
PENDING_PAYMENT ──> PAID ──> SHIPPED ──> OUT_FOR_DELIVERY ──> DELIVERED ──> RETURN_REQUESTED ──> RETURNED
       │              │                                                         │
       v              v                                                         v
PAYMENT_FAILED    CANCELLED                                                DELIVERED (return rejected)
```

A customer can cancel only while the order is `PAID`. Once it ships, the only way back is a return. The return window starts at delivery and lasts the number of days set in the admin panel, 7 by default. Each order keeps the last day it got at delivery, so changing the setting later does not move orders already delivered. An admin can still extend one order by hand.

The refund has its own field, `refundStatus`, with the values `NONE`, `PENDING` and `REFUNDED`.

## How orders publishes

Orders never sends to Kafka in the middle of a request. It uses a pattern called a transactional outbox.

1. A request changes an order, for example a cancel. In the same database transaction, orders saves each event as a row in the `outbox_events` table. The change and its events are saved together, or neither is.
2. A relay inside orders checks the table every half second. It sends unsent rows to Kafka in the order they were saved, and stamps each row as sent once Kafka confirms it.
3. If Kafka refuses a row, the relay stops there and tries again on its next run, so a later event never overtakes an earlier one.

This fixes two problems with sending straight to Kafka:

- A cancel writes two events, `ORDER_CANCELLED` and `REFUND_REQUESTED`. Sent directly, Kafka could take the first and fail on the second, and the refund would never start. With the outbox, both rows are saved with the cancel and both go out.
- With Kafka down, a customer can still check out and an admin can still ship. The events wait in the table and leave when Kafka returns.

Two things follow:

- An event can go out twice, if orders stops after Kafka confirms but before the row is stamped. Consumers already skip repeats by `eventId`.
- Several orders replicas are safe. Each relay run takes a PostgreSQL advisory lock, and only the replica holding it sends.

The metric `orders_outbox_pending_events` shows how many events wait. If it keeps growing, orders cannot reach Kafka.

## Money

Every amount is a whole number of paise. ₹24,999.00 is `2499900`. Whole numbers avoid the rounding errors that decimals cause.
