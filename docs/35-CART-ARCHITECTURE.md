# 35. Cart architecture

How the cart is stored, checked, and shown. Joining two carts and simultaneous changes are in [38](38-CART-MERGING-AND-CONCURRENCY.md), amounts in [36](36-PRICING-AND-DISCOUNT-ENGINE.md), and test results in [39](39-PHASE-07-VERIFICATION.md).

## Two carts, one interface

| | Guest | Signed in |
| --- | --- | --- |
| Stored in | `localStorage` of the browser, key `foodbox-cart` | MongoDB, collection `carts` |
| Priced by | `POST /cart/preview`, which writes nothing | Every `/cart` reply |
| Seen on other devices | No | Yes |
| Protected by | Nothing private is stored | Session, CSRF check, and cart version |

```mermaid
flowchart LR
  UI[Product page, drawer, cart page, checkout] --> P[CartProvider]
  P -->|guest| L[(localStorage)]
  P -->|guest: choices only| V[POST /cart/preview]
  P -->|signed in| C["/cart"]
  P -->|at sign-in, once| M[POST /cart/merge]
  V --> R[measureLines]
  C --> R
  M --> R
  R --> K[(Products, recipes, add-ons)]
  R --> S[(Usable ingredient batches)]
  C --> D[(Cart)]
  M --> D
```

`src/context/CartContext.jsx` is the only place in the frontend that knows what is in the cart. Pages call the same functions for both kinds.

## What identifies a line

A line is one product, one serving size, and one set of extras with their quantities. The order of the extras does not matter. The same choice raises the quantity of the existing line. Any difference makes a new line. The browser (`choiceKey`) and the API (`selectionKey`) use the same rule. Names are never used to identify anything.

| Limit | Value |
| --- | --- |
| Kits per line | 25 |
| Lines per cart | 50 |
| Extras per line | 25 |

A quantity above a limit is refused with an explanation. It is never lowered silently.

## What is stored

**In the browser:** product ID, serving size, extras, quantity, the price and content the customer last agreed to, the coupon code, and names as a reminder while the API cannot be reached. There are no tokens, addresses, contact details, or data of a signed-in cart.

The document has a version number and is read field by field:

| Found | What happens |
| --- | --- |
| Broken JSON or an unreadable line | A copy goes to `foodbox-cart-unreadable`, readable lines stay, and the customer sees a notice |
| An older format, such as a plain list or extras without quantities | Read and converted |
| Product, size, or extra that is no longer offered | The line stays and says why. The customer decides |
| More than 25 kits in a line | The number stays and is reported |
| Storage blocked or full | The cart works until the page closes, and a notice says so |

**In MongoDB:** the same choices, the price and content last agreed to, a reference to the coupon, and a version. Totals are never stored. They are calculated for each reply.

## States of a line

`services/cart-lines.js` checks every line against current records on every read. The first problem in this list becomes the state:

| State | Meaning | How the customer continues |
| --- | --- | --- |
| `PRODUCT_UNAVAILABLE` | The product left the menu | Remove it |
| `VARIANT_UNAVAILABLE`, `ADD_ON_UNAVAILABLE` | The size or an extra is not offered like this | Edit or remove it |
| `QUANTITY_LIMIT` | More than 25 kits | Lower the quantity |
| `UNKNOWN_AVAILABILITY` | The stock cannot be confirmed | Wait, or remove it |
| `INSUFFICIENT_STOCK` | Not enough ingredients | Lower the quantity or remove it |
| `REVIEW_REQUIRED` | Size, ingredients, diet, or allergens changed | Confirm it was checked |
| `PRICE_CHANGED` | The price per kit changed | Accept the new price |
| `VALID` | Nothing to do | |

Every state except `VALID` blocks the checkout. Nothing is replaced, removed, or accepted automatically. A product that is not published shows only the name the customer already knew.

## Stock

- All lines share one pool of ingredients. Two meals with paneer cannot both count on the same 200 g. If each would fit alone but not together, the cart says that they share ingredients.
- A cart **reserves nothing**. Stock is set aside when an order is placed. See [32](32-RESERVATION-AND-CONCURRENCY.md).
- Replies give the largest number of kits that can be ordered, up to 25. They never contain ingredient quantities or batches.

## Pages

| Place | Content |
| --- | --- |
| Badge in the menu | Number of kits |
| Drawer | Lines, quantities, problems, total, link to the full cart |
| `/cart` | Also editing a line, saving for later, the coupon, and clearing after a question |

- Editing opens the same choices as the product page. A cancelled edit changes nothing.
- "Added" appears only after the API has confirmed the change.
- A failed request leaves the cart as it was and offers to repeat the change. An error is never shown as an empty cart.

## Staying up to date

A signed-in cart loads again when the window gets the focus, when the drawer opens, after each change, and when another tab reports a change. This is **not live synchronization**: a page that stays open in front does not notice a change on another device until one of these moments.

## Privacy between accounts

- Every stored answer belongs to one person's ID. When the person changes, answers of the one before are removed and unfinished requests are dropped.
- Signing out shows an empty cart. The private cart never becomes a guest cart.
- Selections that wait for an unfinished or refused merge stay bound to the account that signed in. The next person does not see them.

## Older guest carts

Before Phase 7, the API kept guest carts behind a cookie. Such a cart is merged once when its visitor signs in. No new ones are created, and the old ones are deleted 30 days after their last change.
