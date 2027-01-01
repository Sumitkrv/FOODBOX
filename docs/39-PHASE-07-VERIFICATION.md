# 39. Phase 7 verification

Checked on 30 December 2026 on Windows 11 with Node 20.20.2, Google Chrome, and MongoDB 8.3. Every database was a temporary local one with test data. No real customer, coupon, or stock data was used.

## Automated checks

These cover Phases 1 to 7.

| Check | Command | Status | Result |
| --- | --- | --- | --- |
| Lint | `npm run lint` | PASS | 0 errors, 5 known Fast Refresh warnings |
| Frontend unit tests | `npm test` | PASS | 54 of 54 |
| API tests | `npm run test:server` | PASS | 240 of 240, 0 skipped. Run in three groups at the same time |
| Browser tests | `npm run test:e2e` | PASS | 97 of 97 in the final run |
| Production build | `npm run build` | PASS | Customer script 719.90 kB (221.26 kB compressed), with a warning above 500 kB (ISSUE-28). Admin script 138.50 kB, loaded only for administrators |
| Stock check after the browser tests | `inventory:check` on the test database | PASS | 50 batches, 65 movements, 0 differences |
| Production package advisories | `npm audit --omit=dev` | PASS | 0 in both packages |
| Development tool advisories | `npm audit` | FAIL | 13 in the root package: 2 critical, 7 high, 2 moderate, 2 low (ISSUE-19) |

No package was added in this phase.

The first complete browser run had 3 failures out of 96. The new message area for saved meals counted as a second status message on account pages. It was corrected, one test for a lost merge answer was added, and the complete suite was run again.

## Price regression

Palak Paneer Kit, 2 servings, one Extra Roti, coupon for 10%. Expected: 53,700 − 5,370 = 48,330 paise.

| Place | Status | Evidence |
| --- | --- | --- |
| Product page and quote | PASS | Browser test (₹537.00), `catalogue-search.integration.test.js` |
| Saved cart and preview | PASS | `coupons.integration.test.js` |
| Cart page of a guest, after a refresh, and after signing in | PASS | Browser flow 5 (₹537.00, −₹53.70, ₹483.30) |
| After removing the extra, below the smallest amount | PASS | Browser flow 5: coupon not applied, ₹498.00 |

## Requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Guest cart survives a refresh and holds nothing private | PASS | Browser flow 1, `guest-cart.test.js` |
| Damaged, older, and foreign saved data | PASS | `guest-cart.test.js`, browser test |
| Saved cart on several devices | PASS | `cart.integration.test.js`, browser flow 3 |
| Merge adds once, also with repeats, four requests at once, and a lost answer | PASS | `cart.integration.test.js`, browser tests |
| Refused selections stay available with their reason | PASS | `cart.integration.test.js`, browser test |
| An old page cannot overwrite a newer cart | PASS | `cart.integration.test.js`, browser flow 3 |
| Nobody reaches another person's cart or wishlist | PASS | `cart.integration.test.js` |
| Nothing remains visible after signing out and signing in as someone else | PASS | Browser flow 11 |
| Prices sent by the browser are never used | PASS | `cart.integration.test.js` |
| Changed prices and contents wait for the customer | PASS | `cart.integration.test.js`, browser flow 9 |
| Ingredients are checked for the whole cart | PASS | `cart.integration.test.js`, browser test |
| Carts and previews reserve no stock and use no coupon | PASS | `cart.integration.test.js` |
| Too many kits are refused, not cut | PASS | `cart.integration.test.js`, browser flow 4 |
| Percentage, fixed amount, maximum, smallest amount, and shares per line | PASS | `coupon-rules.test.js` |
| Products, categories, period, first order, and limits | PASS | `coupon-rules.test.js`, `coupons.integration.test.js` |
| A coupon that ends in the cart stops counting | PASS | `coupons.integration.test.js`, browser flow 6 |
| Limits hold under simultaneous use | PASS | `coupons.integration.test.js`: 8 at once for 3 uses, 3 succeeded |
| An order uses a coupon once, and cancelling gives it back | PASS | `coupons.integration.test.js` |
| Administrators create, try, activate, and deactivate coupons on the page | PASS | Browser flow 8 |
| Changing, archiving, stale edits, and recorded changes | PASS | `coupons.integration.test.js` |
| Customers cannot manage coupons | PASS | `coupons.integration.test.js`, browser flow 10 |
| Guessing codes is slowed down | PASS | `coupons.integration.test.js` |
| Hearts, sign-in with a waiting meal, list, move to cart, save for later | PASS | `cart.integration.test.js`, browser flow 7 |
| Products off the menu show no draft content | PASS | `cart.integration.test.js`, browser test |
| A failed request keeps the cart and can be repeated | PASS | Browser test |
| Pages at 390, 768, and 1366 px without sideways scrolling | PASS | Browser tests, and screenshots of cart, drawer, dialogs, favourites, and coupon form reviewed by eye |
| Checkout, orders, accounts, catalogue, and inventory from earlier phases | PASS | Complete API and browser suites |

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| MongoDB Atlas, real Google, email, and Cloudinary accounts | BLOCKED | No credentials |
| Replica set with several members, and a change of the primary | NOT RUN | Only one local member |
| Live website | NOT RUN | It still runs the older version, and nothing was deployed |
| Documented replies compared with real replies | PASS for 122 of 135 operations | 13 are not covered by this comparison (ISSUE-41). All cart, wishlist, and coupon operations are |
| GST on discounted meals | BLOCKED | The business must confirm the rules |
| Safari, Firefox, physical phones, screen readers | NOT RUN | Only Chrome was used |
| Load test | NOT RUN | Planned for Phase 17 |

## Limitations

- The cart is not live. Another device shows a change on focus, after an action, or on reload (ISSUE-70).
- One coupon per cart. There are no automatic offers and no reports beyond the counters.
- Timed coupon holds are built and tested, but no customer flow uses them before online payment in Phase 10.
- Delivery and tax appear only at the checkout.
- The customer script grew by 32 kB. Splitting it is planned for Phase 16 (ISSUE-28).
- Demo extras have no ingredient list, so on a fresh demo database a cart with an extra cannot be ordered until someone adds one (ISSUE-64).
