# 48. Cancellation and reorder

## Who can cancel

| Who | When |
| --- | --- |
| Customer | While `pending_payment` or `confirmed`, or while stopped by an exception before ingredients were issued, and before the cutoff |
| Admin | Any status that allows cancelling (not once out for delivery), with a reason |
| System | An unpaid online order whose payment time passed (used from Phase 10) |

The customer cutoff is the start of the delivery window minus `ORDER_CANCEL_CUTOFF_MINUTES` (default 0). The kitchen starting the order also ends it. This is a default the business can change; FOODBOX has no published cancellation policy yet.

An order with a payment that was authorized or captured cannot be cancelled here, because refunds do not exist yet.

## What comes back

All in one transaction, once, however often the request is repeated.

| Resource | Returned |
| --- | --- |
| Ingredients not issued | Yes, with a `RELEASE` movement per batch |
| Ingredients issued | **No.** Record what can still be used by counting the batch |
| Delivery place | Only while the window still takes bookings |
| Coupon use | Yes |
| Payment | Marked cancelled. Nothing was collected |

The order keeps who cancelled (customer, FOODBOX, or system) and the reason, and writes an event.

## Reorder

`POST /orders/:number/reorder` with `Idempotency-Key` puts the meals of an earlier order into the cart. **It never places an order.**

For every line the API checks that the product is still sold, that the serving size and extras exist and fit their limits, today's price, and the stock together with what is already in the cart. The reply says for each line how many were added, why some were not, and whether the price or the recipe changed. A changed line waits in the cart for the customer to accept it, like any other change.

- What was in the cart stays. Matching lines are joined.
- Old discounts and expired coupons are not applied.
- Repeating a request with the same key adds nothing twice.
