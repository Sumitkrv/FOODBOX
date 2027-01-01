# 27. Product customization and pricing

## What a customer chooses

1. **Serving size:** one variant with its own price.
2. **Extras for each kit:** add-ons with a quantity.
3. **Number of kits:** 1 to 25.

"2 kits × 2 servings = 4 servings" is shown, so the two numbers are not confused.

## Price

```
kit      = serving-size price + sum of (add-on price × quantity per kit)
subtotal = kit × number of kits
```

All amounts are whole paise. Two servings of Palak Paneer with one Extra Roti: 49,800 + 3,900 = 53,700, shown as ₹537.00. Two of these kits: 107,400, shown as ₹1,074.00.

A price is never calculated from another serving size. Tax, delivery, and discounts are added at checkout.

## Provisional price and quote

```mermaid
sequenceDiagram
  participant C as Customer
  participant P as Product page
  participant A as API
  C->>P: Changes size or extras
  P->>P: Shows its own sum at once
  P->>A: After 300 ms: POST /products/:slug/quote
  A-->>P: Checked price, nutrition, and warnings
  C->>P: Add to Box
  P->>A: Asks for the quote again
  A-->>P: Still valid
  P->>A: POST /cart/items (IDs and quantities only)
```

The quote request contains IDs, quantities, and the product `revision`, **never a price**. The revision is a fingerprint of the sizes, prices, add-ons, and recipe that the page was built from. A request with a price field is refused. An answer for an earlier choice is not shown. A quote is not a promise: the cart and the checkout calculate every price again.

| Answer | Meaning | What the page does |
| --- | --- | --- |
| 200 | Price, servings, nutrition, `canOrder`, `warnings` | Shows the price and the time of the check |
| `409 PRODUCT_CHANGED` | The product was edited after the page loaded | Loads it again, lists what changed for this selection, and blocks the button until the customer agrees |
| `422 INVALID_SELECTION` | This size, extra, or quantity is not possible | Loads the product again and explains |
| `404 PRODUCT_NOT_FOUND` | It is no longer published | "This meal just left the menu" |

A change that does not affect the selection, such as another size's price, does not interrupt the customer.

## Extras

Each extra has a smallest and a largest quantity per kit, and may be limited to some serving sizes. If an extra does not fit a newly chosen size, it is removed and the page says why.

## Amounts and nutrition

| Value | Calculation |
| --- | --- |
| Ingredient amount | Recipe amount ÷ recipe servings × servings in the kit. A fixed line stays the same |
| Nutrition per kit | Per serving × servings |
| Nutrition with extras | Per kit + each extra × quantity |

A missing value is never counted as zero. If a chosen extra has no value for a nutrient, the total for that nutrient is "Not known".

## Cart

| Topic | Rule |
| --- | --- |
| Same meal, size, and extras | One line. Adding it again raises the quantity |
| Any difference | A separate line |
| Stored | Product ID, variant ID, quantity, and add-on IDs with quantities. The price at the time of adding is kept only to report a change |
| Price changes later | The line shows the old and the new price |
| Meal, size, or extra no longer offered | The line stays, says why, and blocks checkout until it is changed or removed |
| Carts from before Phase 5 | Read as they are. An add-on without a quantity counts as one |

Since Phase 7, a guest's cart is stored in the browser and priced by the API. See [cart architecture](35-CART-ARCHITECTURE.md).
