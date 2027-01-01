# 38. Cart merging and concurrency

## Signing in with a guest cart

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as MongoDB
  B->>B: Set the guest lines aside under this account, with a new key
  B->>A: POST /cart/merge (lines, Idempotency-Key)
  A->>D: One transaction: check, add, save receipt
  A-->>B: Result for each line, and the cart
  B->>B: Remove added lines, keep refused ones with their reason
```

| Result | Meaning |
| --- | --- |
| `accepted` | Added. An equal line gets a higher quantity |
| `changed` | Added, but the price or content changed since the guest chose it. The customer must review it |
| `rejected` | Not added. The reply gives the reason. The line stays in the browser and can be tried again or dropped |

- A line is added completely or not at all. Quantities are not cut.
- Lines that were in the account already come first and keep their choice.
- The guest coupon is applied afterwards, if the account has none.

### Why nothing is added twice or lost

- The receipt is saved in the same transaction as the cart, with one key per customer. A repeat returns the first answer. A different request with the same key returns `409 IDEMPOTENCY_CONFLICT`. Receipts are kept for 90 days.
- The browser keeps the lines and the key until the answer arrives. After a closed tab or a lost connection, it sends the same request again.
- Only one tab merges at a time, through a browser lock. Where locks are missing, the key still prevents doubles.
- If the API cannot be reached, the cart page says that the selections are still on this device.

## Changing a signed-in cart

Every reply has a `version`. Every change sends the version it was based on.

| Situation | Result |
| --- | --- |
| Version is current | Saved, version rises |
| Changed in another tab or device | `409 CART_CHANGED`. The page loads the current cart and offers to repeat the change |
| Accepting a price that changed again | `409 CART_LINE_CHANGED` |
| Two first requests at the same moment | A unique index allows one active cart. The other request starts again and adds to it |
| Adding without a version | Allowed, because it does not overwrite anything. It needs an `Idempotency-Key` |

- The page sends its own changes one after the other, so quick clicks do not conflict.
- Quantity buttons show the new number at once and send it after 400 ms. Meanwhile, the total is dimmed and the checkout button waits. If the change is refused, the old number returns with the reason.
- Lowering the quantity of a line that is short of stock is always allowed. Raising it needs enough stock.

## Checkout

A checkout quote stores the version of the cart. A later change to the cart returns `409 CART_CHANGED`, and a new price returns `409 QUOTE_CHANGED`. Missing stock returns `409 STOCK_UNAVAILABLE`, and a coupon that stopped counting `422 INVALID_COUPON`. Two orders from one cart are not possible.
