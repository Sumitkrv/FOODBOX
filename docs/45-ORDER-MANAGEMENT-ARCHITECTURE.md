# 45. Order management architecture

Phase 9. This describes what is built. Online payment, refunds, invoices, delivery agents, and location tracking are not part of it.

## Overview

```mermaid
flowchart TB
  subgraph Browser
    CO[Checkout page]
    CU[Customer: history, details, tracking]
    AD[Admin: order list and details]
  end
  subgraph API
    P[Placement: services/checkout.js]
    L[Changes: services/order-lifecycle.js]
    R[Records: services/order-records.js]
    Q[Reads: services/order-reads.js]
    J[Background jobs]
  end
  subgraph Owners["Existing owners of stock, places, coupons"]
    INV[reservations.js]
    SL[slot-holds.js]
    CP[coupons.js]
  end
  DB[(MongoDB replica set)]

  CO -->|POST /orders| P
  CU -->|read, cancel, reorder| Q & L
  AD -->|one action per request| L
  J -->|flag blocked batches, send email| L
  P --> R
  L --> R
  P & L --> INV & SL & CP
  R & Q & INV & SL & CP --> DB
```

One rule keeps the parts apart: **an order never counts stock, places, or coupon uses itself.** It points at the reservation, the slot reservation, and the coupon redemption that its checkout created, and it changes them only through their owners.

## Records

| Collection | One record per | Changes |
| --- | --- | --- |
| `orders` | Order | Status fields only. Items, prices, address, and delivery window are immutable |
| `orderstatushistories` | Event of an order | None. Updates and deletes are refused |
| `orderoperations` | Finished change, by actor and key | None |
| `payments` | Payment attempt | Its own status, apart from the order |
| `orderemails` | Status that a customer is told about | Delivery of the message |

Field lists are in the [database design](04-DATABASE-DESIGN.md#orders).

### The order reference

`FBX-` followed by 32 hexadecimal characters from a random UUID, unique by index. It cannot be guessed, and knowing one gives nothing: every customer query also filters by the signed-in user.

### Snapshots

An order keeps what was bought as it was: names, serving size, extras, unit and line amounts, discount and tax share of each line, the picture address, the recipe and its revision, the address, the delivery window and area name, and the totals. Catalogue, price, or address changes never alter it. The picture file itself may later be removed, and the page then shows a placeholder.

The line shares of discount and tax are split by largest remainder, so they add up to the order totals exactly.

## Payment is separate from fulfillment

| Payment status | Meaning |
| --- | --- |
| `pending_collection` | Cash is to be collected at the door. Every new order starts here |
| `captured` | An administrator recorded the cash after delivery |
| `cancelled` | The order was cancelled before anything was collected |
| `pending` | The same as `pending_collection`, on orders from before Phase 9 |

`authorized`, `failed`, `partially_refunded`, and `refunded` exist for online payment in Phase 10 and are never set now. Placing, packing, dispatching, and delivering never mark an order as paid.

Cash on delivery is off unless `ORDER_COD_ENABLED=true`. While off, no checkout can be reserved or placed (`PAYMENT_METHOD_UNAVAILABLE`).

## Messages and events

Every change writes its event, and the message to send, in the same transaction. Nothing outside the database is called inside a transaction. A background job sends the messages later, so a slow or broken mail server cannot undo or delay an order. A repeated status, such as a second dispatch, sends nothing again, and fulfillment exceptions send no message.

The events are `ORDER_CREATED` (reserved for online payment), `ORDER_CONFIRMED`, `ORDER_PREPARING`, `ORDER_INGREDIENTS_ISSUED`, `ORDER_PACKED`, `ORDER_DISPATCHED`, `ORDER_DELIVERED`, `ORDER_CANCELLED`, `ORDER_DELIVERY_FAILED`, `ORDER_FULFILLMENT_EXCEPTION`, and `ORDER_EXCEPTION_RESOLVED`.

## API

| Route | Who | Purpose |
| --- | --- | --- |
| `POST /orders` | Customer | Place an order from a reserved checkout |
| `GET /orders`, `GET /orders/:number` | Owner | History with `view` and pages, and details |
| `GET /orders/:number/timeline` | Owner | Status and events. `/tracking` is the older name |
| `GET /orders/:number/receipt` | Owner | Text receipt |
| `POST /orders/:number/cancel`, `/reorder` | Owner | See [cancellation and reorder](48-CANCELLATION-AND-REORDER.md) |
| `GET /admin/orders`, `GET /admin/orders/:number` | Admin | Search, filters, sorting, and everything about one order |
| `POST /admin/orders/:number/transition` | Admin | One step of fulfillment |
| `POST /admin/orders/:number/issue-inventory` | Admin | Take the ingredients from stock |
| `POST /admin/orders/:number/cancel` | Admin | Cancel with a reason |
| `POST /admin/orders/:number/resolve-exception` | Admin | Resume, or use other batches |
| `POST /admin/orders/:number/cod-collection` | Admin | Record the collected cash |

`:number` is the order reference. There is no route that writes fields of an order. `POST /checkout/orders` and `POST /admin/orders/:number/transitions` were replaced; the website was their only user.

The admin list searches by reference (also its beginning), customer email, phone number, or name, and filters by fulfillment status, payment status, delivery date, and order date. Sorting is chosen from three fixed names.

## Pages

| Page | Path |
| --- | --- |
| Confirmation | `/dashboard/orders/:number/confirmation` |
| History | `/dashboard`, tab Order History |
| Details, cancel, reorder | `/dashboard/orders/:number` |
| Tracking | `/track` |
| Admin list and details | `/admin/orders`, `/admin/orders/:number` |

The pages show only recorded events, followed by the steps still ahead. There is no rider, map, or estimated arrival, because FOODBOX has no such data. Pages of open orders ask the API again every 20 seconds while visible.

## Security

- Customer routes filter by owner inside the query, so another customer's reference answers `404`.
- Admin routes are checked for the role by the API. Every change needs a CSRF token.
- Request bodies are strict: an amount, status, or user sent by the browser is refused.
- Replies are built from lists of allowed fields. Customers never see batches, staff notes, or who acted.
- The logs contain no addresses or phone numbers.

See [state machine](46-ORDER-STATE-MACHINE.md) and [transactions](47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md).
