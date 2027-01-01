# 42. Checkout architecture

Built in Phase 8. A **checkout session** keeps everything an order needs for a short time. It is not an order. How it is kept consistent is in [43](43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md).

## Flow

```mermaid
flowchart TD
  C[Cart] --> S{Signed in?}
  S -->|no| L[Sign in, guest cart joins the saved cart] --> A
  S -->|yes| A[1. Address and PIN check]
  A --> T[2. Delivery date and time]
  T --> R[3. Review: quote with the final total]
  R -->|Reserve and continue| P{Everything still the same?}
  P -->|no| R
  P -->|yes| H[4. Reserved for 15 minutes]
  H -->|Place order, cash on delivery| O[Order]
  H -->|Cancel, time out, or a change| E[Released, cart kept]
  E --> R
```

The website never preselects a date or time. A changed cart line, price, stock level, coupon, or delivery rule stops the checkout and says why.

## Quote

`POST /api/v1/checkout/quote` with `addressId`, `slotId`, and the cart `version`. **The browser sends no amounts**, and any unknown field is refused. The server:

1. requires a tax setting, a non-empty cart, and the current cart version;
2. reads the customer's own address, its active area, and the chosen window;
3. checks every line: price, product content, and ingredients that will still be usable at the **end of the delivery window**;
4. checks the coupon;
5. calculates meal kits, discount, delivery, and tax.

It writes nothing. The reply has the items, amounts, address, window, how long a hold would last, the versions of every record used, and a **fingerprint** of what the customer agrees to.

## Session

`POST /api/v1/checkout/sessions` sends the same choice, the fingerprint, and an `Idempotency-Key`. The server calculates everything again. A different fingerprint answers `409 QUOTE_CHANGED` with the current quote, and nothing is reserved. The browser's fingerprint is never trusted as the price.

The session copies items, address, window, and amounts, and these cannot be edited afterwards. One customer has at most one open session.

```mermaid
stateDiagram-v2
  [*] --> HELD: ingredients, place, and coupon reserved together
  HELD --> CONSUMED: order placed
  HELD --> CANCELLED: customer cancels
  HELD --> EXPIRED: time ran out
  HELD --> INVALIDATED: something changed
```

`GET /checkout/sessions/:id` and `GET /checkout/sessions/current` show a session. Reading never extends it, and an open one that no longer fits the shop ends when it is read.

## The website

- The page is `/checkout`, for customer accounts. Staff accounts are refused.
- The address of an open session is `/checkout?session=<id>`. Without it, the page finds the open session by itself, so a reload, another tab, or another device shows the same reservation.
- The countdown uses the server's `expiresAt` and `serverTime`, so a wrong device clock does not matter. At zero the page asks the API what happened. It shows a warning under two minutes.
- A request that gets no answer is repeated with the same key, so nothing is reserved twice.
- A guest who signs in during checkout returns to it, with the guest cart added to the saved one. Only addresses inside the website are followed after sign-in.

## Placing the order

`POST /api/v1/orders` with `checkoutSessionId`, `paymentMethod: "cod"`, the accepted `fingerprint`, and an `Idempotency-Key`. It replaced `POST /checkout/orders` in Phase 9.

The order **takes over** what the session holds and never reserves again. One session gives at most one order, and a repeat returns it. See [order transactions](47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md#placing-an-order). Online payment is Phase 10. No card or UPI detail is asked for, and nothing is charged.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `CHECKOUT_TAX_MODE` | None | Required. See [40](40-DELIVERY-SERVICEABILITY.md#tax) |
| `ORDER_COD_ENABLED` | `false` | Must be `true`, or nothing can be reserved or ordered |
| `CHECKOUT_HOLD_TTL_SECONDS` | `900` | How long a session holds, 60 to 3,600 |
| `DELIVERY_BOOKING_HORIZON_DAYS` | `7` | How far ahead can be booked |

## Limits

- The price of one window is the only surcharge. No express or distance pricing.
- At most 20 sessions per 15 minutes can be prepared from one IP address.
- The open-checkout page does not update by itself. It refreshes when it gets the focus, every minute, and when the time ends.
