# 37. Wishlist and coupons

## Wishlist

A saved meal belongs to one account. It keeps a reference to the product, and optionally the size and extras when it was saved from the cart.

| Topic | Rule |
| --- | --- |
| Where | Hearts on cards and product pages, "Save for later" in the cart, and **Dashboard > Favourite Meals** |
| Not signed in | The heart leads to the sign-in page. The meal is saved right after signing in, if that happens within 30 minutes in the same tab |
| Limit | 200 meals per account, 12 per page |
| Shown | Current name, price, and availability. A product that left the menu shows only its old name |
| Move to cart | Uses the saved choice, or the only size. Otherwise the customer chooses a size first |
| Safety | Moving is one transaction. The meal leaves the wishlist only if the cart accepted it |

## Coupons for administrators

Open **Admin > Coupons**.

1. **New coupon:** enter the code, the discount in rupees or percent, and the period in India time.
2. Try an amount in the form. The result comes from the API, from the same calculation as in the cart.
3. Limit it to products or categories if needed.
4. Set how often it can be used, in total and per customer. Empty means no limit.
5. Create it. It is **inactive** until you press **Activate**.

| Topic | Rule |
| --- | --- |
| Code | 2 to 32 letters, digits, hyphens, or underscores. Capital and small letters are the same. It never changes |
| Products and categories | A meal counts when it is listed **or** one of its categories is |
| State | Inactive → active → inactive or archived. The page also shows "Scheduled" and "Expired" from the dates |
| Deleting | Not possible. An archived coupon cannot be used and stays for past orders |
| Two administrators | The second change is refused and asks to load the current version |
| History | Each change records the person and the names of the changed fields |
| Counters | From real orders. A cancelled order gives its use back |

FOODBOX ships without coupons. None are listed publicly.

## When a coupon counts

The checks run in this order, on every read of the cart and again at the order:

| Reason | Meaning |
| --- | --- |
| `UNAVAILABLE` | Unknown, inactive, archived, or not started. One answer for all, so codes cannot be found by guessing |
| `EXPIRED` | The period is over |
| `SIGN_IN_REQUIRED` | The coupon has a limit per customer or is for a first order |
| `NO_ELIGIBLE_ITEMS` | Nothing in the cart belongs to the offer |
| `MINIMUM_NOT_MET` | The eligible lines are below the smallest amount |
| `FIRST_ORDER_ONLY` | The customer already has an order that was not cancelled |
| `CUSTOMER_LIMIT`, `USED_UP` | A limit is reached |

A coupon that stops counting stays in the cart with the reason and gives no discount. It blocks the checkout until it is removed or counts again. **A coupon in a cart is not reserved** and can end before the order.

## Uses

A cart or a preview never uses a coupon. Only an order does:

```mermaid
stateDiagram-v2
  [*] --> HELD: checkout starts
  HELD --> CONFIRMED: order saved
  HELD --> RELEASED: given up
  CONFIRMED --> RELEASED: order cancelled
```

- Holding a use also changes a counter in the coupon, inside the transaction. Two orders therefore cannot take the last use together: the database repeats the slower one, which then sees the limit.
- Each use has an operation key. A repeated request does not count twice.
- A hold that is not confirmed ends by its time and no longer counts. Phase 10 can use this for online payment. Cash orders hold and confirm in one transaction.
- Orders from before Phase 7 have no such record. They are counted from the coupon code in the order.

## Protection

- Coupon rules, counters, and notes are visible only to administrators.
- After 15 unusable codes in 15 minutes, an address must wait, and one security event is stored. It contains neither the code nor the address.
- Extra fields in requests, such as a discount, are refused.
