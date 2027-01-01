# 36. Pricing and discounts

Every amount comes from the API. The browser sends IDs and quantities. A request that contains a price as an instruction is refused.

## Order of calculation

```
kit      = serving-size price + sum(extra price × its quantity)
line     = kit × number of kits
subtotal = sum of the lines with a valid choice
discount = coupon applied to its eligible lines
total    = subtotal − discount
```

Delivery and tax are added only at the checkout, where the address and slot are known. The cart shows "At checkout" for both and does not guess them.

All amounts are whole paise. Rates are whole hundredths of a percent (basis points). Calculations use integers only.

| Function | File in `server/src/services` | Used by |
| --- | --- | --- |
| `priceSelection` | `pricing.js` | Product quote, cart, preview, merge, checkout |
| `measureLines` | `cart-lines.js` | Cart, preview, merge, checkout |
| `evaluateCoupon`, `allocateDiscount` | `coupon-rules.js` | Cart, preview, checkout |

There is one copy of each rule. The frontend displays the results. The product page adds up a selection before it is confirmed, and compares its result with the quote.

## Reference example

Palak Paneer Kit, 2 servings, one Extra Roti, a coupon for 10%:

| | Paise | Shown |
| --- | --- | --- |
| Serving size | 49,800 | ₹498.00 |
| Extra | 3,900 | ₹39.00 |
| Subtotal | 53,700 | ₹537.00 |
| Discount | 5,370 | −₹53.70 |
| Total | 48,330 | ₹483.30 |

Tests check these numbers in the rules, the API, the saved cart, the preview, the merge, and the browser.

## Lines that need a decision

- A line whose size or extra is not offered has **no price** and adds nothing.
- A line with too little stock or a new price keeps its price, so the customer can compare. The sum is then labelled "So far, not final", and the checkout is blocked.
- The checkout calculates everything again. A difference returns `409 QUOTE_CHANGED`.

## Discounts

| Rule | Behaviour |
| --- | --- |
| Percentage | Of the eligible lines, rounded to the nearest paisa. Half a paisa is rounded up |
| Fixed amount | Never more than the eligible lines |
| Highest discount | Optional, for percentages |
| Smallest amount | Compared with the eligible lines, not the whole cart |
| Base | Meal kits and their extras. Never delivery or tax |
| Coupons per cart | One. They are never combined |

The total cannot become negative.

### Sharing a discount between lines

Each eligible line gets its share in proportion to its amount, so refunds and tax can use it later. Shares are rounded down first. The remaining paise go one by one to the lines that lost the most by rounding, and to the earlier line when two lost the same. The shares always add up to the discount exactly. Lines that are not eligible get zero.

Example: ₹1.00 off three lines of ₹10.00 gives 34, 33, and 33 paise.
