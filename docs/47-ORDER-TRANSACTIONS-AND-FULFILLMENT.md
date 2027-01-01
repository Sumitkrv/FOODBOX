# 47. Order transactions and fulfillment

Every change of an order runs in one MongoDB transaction (`commerceTransaction`) and needs a replica set. Without one, the change is refused and nothing is saved.

## Placing an order

`POST /api/v1/orders` with `Idempotency-Key`:

```json
{ "checkoutSessionId": "…", "paymentMethod": "cod", "fingerprint": "…" }
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as MongoDB
  B->>A: POST /orders + key
  A->>D: was this key used by this customer?
  alt same key, same request
    A-->>B: 200, the existing order
  else
    A->>D: begin transaction
    A->>D: check checkout: owner, fingerprint, HELD, not expired, still valid
    A->>D: commit ingredients, delivery place, coupon use
    A->>D: create order, payment, history event, operation
    A->>D: checkout CONSUMED, cart emptied, audit
    A->>D: commit
    A-->>B: 201, the new order
  end
```

The API checks, in order: signed-in customer, CSRF token, strict body, key, that the checkout is the customer's, that the fingerprint is the accepted one, that it is held and not expired, that the payment method is enabled, that address, delivery area, window, prices, offers, and batches are still as accepted, and that each resource can be committed. Any failure rolls back everything, including what was already committed.

| Situation | Result |
| --- | --- |
| Same key again | The same order, `200` |
| Same key, different request | `409 IDEMPOTENCY_CONFLICT` |
| Another key for a consumed checkout | The same order, `200` |
| Two requests at once | One order. Unique indexes on checkout and on actor with key decide |
| Checkout expires at the same moment | Either an order with everything committed, or `CHECKOUT_ENDED` with everything released |
| Fingerprint differs | `409 QUOTE_CHANGED` |

The cart can be emptied as a whole because any change of the cart ends its checkout: at this moment it holds exactly what was bought.

The website keeps the key until it has an answer, so pressing the button again after a lost connection finds the order.

## Inventory: committed, then issued

| Step | Reservation | Stock on hand | Movement |
| --- | --- | --- | --- |
| Checkout reserved | `HELD` | Unchanged, reserved goes up | `RESERVE` |
| Order placed | `COMMITTED` | Unchanged | `COMMIT` |
| Ingredients issued | `CONSUMED` | **Goes down** | `CONSUMPTION` per batch |
| Cancelled before issue | `RELEASED` | Unchanged, reserved goes down | `RELEASE` |

Issuing is its own action, `POST /admin/orders/:number/issue-inventory`. It happens once: the operation key, the order version, and the reservation state each prevent a second use. An order cannot be marked packed without it.

## Delivery place

Placing moves the place from held to committed. Cancelling gives it back only while the window still takes bookings. After the cutoff the place stays used, because nobody else could book it.

## Coupon

The use is confirmed when the order is placed. Cancelling an order that was not paid gives the use back, and the coupon limits count it as unused.

## One change, one time

`changeOnce` in `services/order-lifecycle.js` reads the order inside the transaction, looks for the operation key, checks the version, does the work, and records the operation. Mongoose optimistic concurrency and the transaction's write conflicts stop two changes of the same order from both succeeding.

| Race | Outcome |
| --- | --- |
| Two administrators issue | One succeeds, stock is used once |
| Cancel against issue | One succeeds. Either released, or consumed and still preparing |
| Cancel repeated | One cancellation, one release |
| Batch quarantined before issue | Issue refused (`BATCH_BLOCKED`) and the order is stopped with the reason |

## History

Each event has a number within its order, unique by index, the old and new status, time on the server, source, actor and role, customer reason, staff note, operation key, and request ID. Placement writes one record, `ORDER_CONFIRMED`, without an old status.

## Checks

```bash
npm --prefix server run db:indexes       # after updating, for the new indexes
npm --prefix server run inventory:check  # balances, movements, and reservations agree
npm --prefix server run delivery:check   # slot counts and checkouts agree
```
