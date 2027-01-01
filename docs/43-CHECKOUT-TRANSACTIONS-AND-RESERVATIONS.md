# 43. Checkout transactions and reservations

How a checkout holds three things at once without overselling. Built in Phase 8 on the ingredient reservations of [32](32-RESERVATION-AND-CONCURRENCY.md).

## What a session holds

| Hold | Record | Guard against overselling |
| --- | --- | --- |
| Ingredients, earliest expiry first | `InventoryReservation`, service `checkout-session` | Batch updates that only match while enough is free |
| One place in the delivery slot | `SlotReservation`, plus `heldCapacity` of the slot | One update that only matches while `held + committed + 1 ≤ capacity` |
| One use of the coupon, if any | `CouponRedemption` | Counters checked in the same transaction |

All three have the **same `expiresAt`**: the earliest of the holding time, the end of bookings for the slot, and the end of the coupon.

## One transaction

Preparing a session is one MongoDB transaction (`commerceTransaction`):

1. a request with the same key is answered from the saved session;
2. the cart version is checked;
3. the address, area, window, lines, coupon, and amounts are read again;
4. the fingerprint must match;
5. an older open session of the customer ends;
6. ingredients, slot place, and coupon use are reserved;
7. the session and an audit event are written.

If any step fails, nothing is saved. There is no fallback without transactions: a database that is not a replica set answers `503 TRANSACTIONS_UNAVAILABLE`. Work after the commit, such as refreshing stock caches, runs only when the commit succeeded.

Placing the order is also one transaction: commit the three holds, create the order, its pending payment and email, mark the session consumed, and empty the cart.

## Database rules

| Index | Guarantees |
| --- | --- |
| Session `user`, only while `HELD` | One open session per customer |
| Session `user` + `idempotencyKey` | One session per key |
| Slot reservation `checkout` | One place per session |
| Slot `zone` + start + end | No window twice |
| Area `postalCodes`, only while active | A PIN code in one active area |
| Order `checkoutSession` | One order per session |

Run `npm --prefix server run db:indexes` after updating.

## Repeated and simultaneous requests

| Case | Result |
| --- | --- |
| Same key and same body | `200` with the same session |
| Same key, different body | `409 IDEMPOTENCY_CONFLICT` |
| No `Idempotency-Key` | `422` |
| Another tab prepares exactly the same | The existing session, without more time |
| Another tab prepares something else | The older one ends (`REPLACED`) |
| Cancel twice, or cancel and expiry together | Released once |
| Order request repeated | The same order |

## What ends a checkout

| Cause | How it is noticed | Reason |
| --- | --- | --- |
| Customer cancels | `POST /checkout/sessions/:id/cancel` | `CUSTOMER_CANCELLED` |
| Time ran out | Background job, next read, or the next checkout that needs the room | `TIME_RAN_OUT` |
| Cart changes | In the same transaction as the cart change | `CART_CHANGED` |
| Address edited or removed | In the same transaction | `ADDRESS_CHANGED` |
| Area off, paused, or PIN removed; slot off | Right after the administrator's confirmed change | `DELIVERY_UNAVAILABLE`, `SLOT_UNAVAILABLE` |
| Price, product, coupon, tax, or blocked batch | Background job, next read, or the order step | `DETAILS_CHANGED`, `ITEM_UNAVAILABLE`, `COUPON_UNAVAILABLE` |

Ending releases all three holds together. **The cart is kept**, and the coupon use is given back. A customer's own holds do not count against their cart, so checking the cart does not report a shortage caused by their own session.

The background job runs in the API process every `INVENTORY_SWEEP_INTERVAL_SECONDS`. It reads what is due from the database, so it also works after a restart and with several processes.

Ended sessions without an order are deleted 90 days later, because they contain an address. Open and consumed sessions are never deleted by time.

## Checks

```powershell
npm --prefix server run delivery:check
```

It compares the numbers of every slot with its reservations and orders, and every open session with what it should hold. It only reads, and exits with code 1 on a difference. `inventory:check` does the same for stock.

## Concurrency tests

`server/test/checkout-races.integration.test.js`:

1. the last place in a slot goes to one customer;
2. the last use of a coupon goes to one customer;
3. checkouts that share an ingredient never take more than there is;
4. when the slot fails after the ingredients were reserved, nothing is saved;
5. one customer who sends the same request many times gets one checkout;
6. a cancellation and the expiry together release everything once;

plus a checkout and stock work by the shop at the same time without a deadlock.
