# 06. Issue register

**Before** means the committed version `4463f51`, unless stated otherwise. Paths are relative to the repository root. Phases refer to the [roadmap](07-IMPLEMENTATION-ROADMAP.md).

| Status | Meaning |
| --- | --- |
| Fixed | Changed, and covered by a check that passed |
| Fixed, not verified | Changed, but could not be tested here |
| Open | Not fixed. Assigned to a phase |

## Issues named in the project brief

### ISSUE-01: Admin pages were public

- **Severity:** Critical
- **Files:** `src/App.jsx`, `src/components/auth/RequireAuth.jsx`, `server/src/routes/private.js`
- **Reproduce:** Open `/admin/payments` signed out. All eight admin pages rendered with invented revenue, customers, and payments.
- **Root cause:** Routes had no session or role check, and there was no backend.
- **Solution:** The browser sends visitors to sign in, and the API requires the `ADMIN` role for everything under `/admin`.
- **Status:** Fixed. Tests: `ISSUE-01` in `tests/e2e/regressions.spec.js`, and the auth integration suite.
- **Phase:** 1 to 3

### ISSUE-02: Add-ons lost their price in the cart

- **Severity:** High
- **Files:** `src/context/CartContext.jsx`, `src/pages/ProductPage.jsx`, `src/components/cart/`
- **Reproduce:** Choose 2 servings of Palak Paneer and Extra Roti. The product page showed ₹537, and the cart showed ₹498.
- **Root cause:** The product page never passed the add-ons to the cart, and the cart total counted only price and servings.
- **Solution:** The cart sends the size and add-on codes. The API calculates every price, and the cart lists each part of it.
- **Status:** Fixed. Tests: `ISSUE-02/05/08` in the browser, and unit tests.
- **Phase:** 1, 7

### ISSUE-03: Checkout accepted a blank address

- **Severity:** High
- **Files:** `src/pages/CheckoutPage.jsx`, `src/components/account/AddressBook.jsx`, `src/lib/address-validation.js`
- **Reproduce:** Leave the address empty and continue. The order summary opened.
- **Root cause:** The inputs were never read, and the button only changed the step.
- **Solution:** Every required field is checked in the browser with its own message, and again by the API. A saved address and an open slot are needed to continue.
- **Status:** Fixed. Tests: `ISSUE-03/08` in the browser, and unit tests for phone and PIN formats.
- **Phase:** 1, 8

### ISSUE-04: Tracking showed invented data

- **Severity:** High
- **Files:** `src/pages/TrackPage.jsx`, `server/src/services/order-reads.js`
- **Reproduce:** Track `QA-NONEXISTENT`. It showed "Live GPS Telemetry", "1.8 km Left", and "12 Mins".
- **Root cause:** Timers and fixed text. No order was looked up.
- **Solution:** Tracking reads the signed-in customer's own order and shows only recorded status changes. Unknown references show an error.
- **Status:** Fixed. Test: `ISSUE-04`.
- **Phase:** 1, 9, 13

### ISSUE-05: The cart was empty after a refresh

- **Severity:** High
- **Files:** `src/context/CartContext.jsx`, `server/src/services/cart.js`
- **Reproduce:** Add a kit and reload.
- **Root cause:** The cart lived only in page memory.
- **Solution:** Carts are stored in MongoDB. Guests are identified by an HttpOnly cookie for 30 days, and the cart merges at sign-in.
- **Status:** Fixed. Tests: `ISSUE-02/05/08`, and the commerce integration suite.
- **Phase:** 1, 7

### ISSUE-06: Public dashboard with an invented customer

- **Severity:** High
- **Files:** `src/pages/DashboardPage.jsx`, `src/App.jsx`
- **Reproduce:** Open `/dashboard` signed out. It showed "Welcome Back, Amit!", three invented orders, and a ₹450 wallet.
- **Root cause:** Fixed text and no session check.
- **Solution:** The dashboard needs a session and shows that customer's records. The wallet tab was removed because no wallet exists.
- **Status:** Fixed. Test: `ISSUE-06`. The reported mix-up between tabs **was not reproduced** in the committed version, even with fast clicking.
- **Phase:** 1, 12

### ISSUE-07: Nutrition mixed up serving and total values

- **Severity:** Medium
- **Files:** `src/pages/ProductPage.jsx`, `src/lib/nutrition.js`
- **Reproduce:** Choose 2 servings. 640 kcal appeared with the caption "per serving".
- **Root cause:** The value was multiplied, but its label was not changed.
- **Solution:** The page shows the per-serving value and, separately, the total for the chosen servings. Values with an unknown basis are not multiplied.
- **Status:** Fixed. Tests: `ISSUE-07`, and unit tests. The nutrition figures themselves have not been verified by the business.
- **Phase:** 1, 4

### ISSUE-08: The checkout summary did not add up

- **Severity:** High
- **Files:** `src/pages/CheckoutPage.jsx`, `src/components/account/OrderSummary.jsx`, `src/components/cart/LineBreakdown.jsx`
- **Reproduce:** Check out 2 servings. The line showed ₹249, but the subtotal was ₹498.
- **Root cause:** The line used the base price, and the total used the serving price.
- **Solution:** All amounts come from one API calculation, and each line shows how it was reached.
- **Status:** Fixed. Test: `ISSUE-03/08` places an order of ₹537 plus ₹40 delivery, ₹577 in total.
- **Phase:** 1, 7

### ISSUE-09: Admin buttons did nothing

- **Severity:** Medium
- **Files:** `src/pages/admin/`
- **Reproduce:** Press Add Stock or Create Coupon.
- **Root cause:** The buttons had no handlers.
- **Solution:** Stock, coupons, slots, catalogue, and orders use the API. Users, payments, and analytics state that data is unavailable.
- **Status:** Partly fixed. Payments were connected in Phase 10. Users and analytics are open for Phase 14.
- **Phase:** 1, 6, 10, 14

### ISSUE-10: Claims without evidence

- **Severity:** High
- **Files:** `src/components/home/`, `src/components/layout/Footer.jsx`, `src/pages/`, `src/lib/`, `index.html`
- **Reproduce:** Read the homepage, About, Contact, and policy pages.
- **Root cause:** Demo marketing text was written as fact: customer counts, ratings, testimonials, certifications, chefs, and contact details.
- **Solution:** The claims were removed or replaced with statements the code supports. No replacement figures were invented.
- **Status:** Fixed. The route tests fail if known claims return. Real details are needed from the business (ISSUE-29).
- **Phase:** 1

## Issues found during the audit

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-11 | Critical | The live site has no API. This version cannot load the menu, carts, or accounts there | Static Vercel hosting only; `vercel.json` | Host the API and database, then route `/api/v1` to it before the page fallback | Open, blocks release | 18 |
| ISSUE-12 | High | 60 signed-out page views from one IP address blocked sign-in for 15 minutes | Session checks used the sign-in limit; `server/src/routes/auth.js` | Requests without a session cookie are answered before the limit | Fixed, API test | 1 |
| ISSUE-13 | Medium | Customers could not choose servings (working tree only) | The seed created one size per kit; `server/src/services/catalog-seed.js` | Four stocked sizes at the original price per serving | Fixed, model and browser tests | 1 |
| ISSUE-14 | Medium | The newsletter reported success without saving. The contact form and several links did nothing | `Footer.jsx`, `ContactPage.jsx` | False success and dead links removed. The form states that it is unavailable | Fixed, route tests | 1, 15 |
| ISSUE-15 | Medium | Keyboard focus could leave the open cart | No dialog behaviour; `CartSidebar.jsx` | Focus stays inside, Escape closes it, and focus returns | Fixed, browser test | 1 |
| ISSUE-16 | Low | "How It Works" did not scroll from other pages | `ScrollToTop.jsx` | Waits for the section, then scrolls | Fixed, browser test | 1 |
| ISSUE-17 | Low | Lint reported 308 errors | The rules did not recognise JSX; `eslint.config.js` | Rule added, 12 real errors fixed | Fixed, 0 errors and 5 warnings | 1 |
| ISSUE-18 | High | Known vulnerabilities in the router package | React Router 7.15.1 | Updated to 7.18.8 | Fixed, 0 production advisories | 1 |
| ISSUE-19 | Medium | 13 advisories in development tools, 2 critical | Vite and its dependencies | Stop the dev server, run `npm audit fix`, and retest | Open | 17 |
| ISSUE-20 | Medium | Missing API paths would return a web page | Catch-all rewrite in `vercel.json` | The fallback now skips `/api` | Fixed, not verified on Vercel | 1, 18 |
| ISSUE-21 | Medium | No delivery-agent portal | Not built | Accounts and access rules exist since Phase 3. The portal follows | Open | 13 |
| ISSUE-22 | Medium | Stock counted finished kits, not ingredients, batches, or expiry | Not built | [Ingredient stock](30-INVENTORY-ARCHITECTURE.md) with batches, a ledger, and reservations | Fixed, integration and browser tests | 6 |
| ISSUE-23 | High | Cash on delivery is the only payment method | Not built | Online payment built in Phase 10. It still needs a check with a Razorpay test account, then a live review (ISSUE-85) | Partly fixed, tested against a stand-in | 10 |
| ISSUE-24 | Low | Databases seeded earlier keep the old sizes and nutrition basis | The seed never changes existing records | Edit in Admin, or seed a fresh development database. The [conversion](23-CATALOGUE-MIGRATION-GUIDE.md) keeps sizes and drops nutrition whose serving basis is unknown | Closed, by design | 4 |
| ISSUE-25 | Medium | Rate limits are per process and per IP, so mobile users on shared addresses could be blocked | In-memory limits; `server/src/middleware/security.js` | Shared or edge limit, then tune with real traffic | Open | 17 |
| ISSUE-26 | High | The product total was cut off, for example "₹249.C" | Fixed-width box; `ProductPage.jsx` | The box now fits its price | Fixed, browser test | 1 |
| ISSUE-27 | High | Page titles were white on white on Contact, Terms, Privacy, Track, Dashboard, and Order details | `gradient-hero` was never defined; `src/index.css` | Added with the existing brand colours | Fixed, browser test | 1 |
| ISSUE-28 | Medium | Slow loading: a 720 kB script (588 kB in Phase 1, 688 kB in Phase 6) and a 10.3 MB image | One script for all customer pages; `public/family-feast.png` | Admin pages load separately since Phase 5. Split the customer pages and resize images | Open | 16 |
| ISSUE-29 | High | Contact details, FSSAI and GST details, delivery areas, and reviewed policies are missing | Business input; `src/lib/site.js` | The owner supplies them | Open, blocks release | 18 |
| ISSUE-30 | Low | Leftover Next.js files and unused components | Earlier project versions | Remove after the owner agrees | Open | 16 |
| ISSUE-31 | Low | Every page has the same browser title | One `index.html` title | Titles per page | Open | 16 |
| ISSUE-32 | Low | The admin form for delivery slots asked for paise | `AdminCommerceForm.jsx` (removed) | New area and slot forms take rupees | Fixed, browser test | 8 |

## Issues found in Phase 2

"Before" means the uncommitted backend at the start of Phase 2.

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-33 | Medium | The seed could add demo drafts to a production database | Only publishing was blocked; `server/scripts/seed-catalog.js` | All seeding is refused in production and for production-looking names | Fixed, unit test | 2 |
| ISSUE-34 | Medium | One failed connection at startup stopped the API | No retry; `server/src/config/database.js` | Limited retries for network failures only | Fixed, integration test | 2 |
| ISSUE-35 | Medium | During shutdown, the API still reported itself as ready | `server/src/server.js` | Readiness turns off first | Fixed, integration test | 2 |
| ISSUE-36 | Medium | Private values passed to the logger would be printed | No redaction; `server/src/config/logger.js` | Redaction by field name, and errors reduced to type and code | Fixed, unit test | 2 |
| ISSUE-37 | Low | A form or text body was silently ignored, and a wrong method returned 404 | `server/src/app.js`, `error-handler.js` | 415 and 405 with clear messages | Fixed, unit test | 2 |
| ISSUE-38 | Low | A slow API was reported as unreachable | `src/lib/auth-client.js` | The new API client reports timeouts separately | Fixed, unit test | 2 |
| ISSUE-39 | Medium | Node 20, used for testing, no longer receives security updates | Local installation | Move to Node 24 LTS and repeat the tests | Open | 17 |
| ISSUE-40 | Low | Kits seeded earlier have no links to ingredients and add-ons | The seed never changes existing records | `db:catalog` moves recipes, ingredients, and add-ons to their own records and links them | Fixed, integration test | 4 |
| ISSUE-41 | Low | The contract test does not cover every documented operation: 21 of 79 in Phase 2, 21 of 86 in Phase 3, 16 of 108 after Phase 5, 16 of 128 after Phase 6, 13 of 135 after Phase 7, 11 of 148 after Phase 8, 10 of 152 after Phase 9, 22 of 164 after Phase 10 (most payment replies are checked against their schemas in `payments.integration.test.js` instead) | `server/test/contract.integration.test.js` | Add them as each phase reviews its routes | Open | 3 to 9 |

## Issues found in Phase 3

"Before" means the uncommitted backend at the start of Phase 3.

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-42 | High | Two tabs that renewed the session together could sign the customer out | Any repeated token counted as theft; `server/src/services/auth-sessions.js` | One request wins, and a repeat within 10 seconds is harmless | Fixed, API and browser tests | 3 |
| ISSUE-43 | Medium | After a session ended, the visitor's guest cart stayed closed | Dead cookies were kept; `server/src/controllers/auth.js` | A failed renewal clears them | Fixed, API test | 3 |
| ISSUE-44 | Medium | Twelve wrong passwords from anywhere blocked the owner for 15 minutes | One limit per account; `server/src/services/auth-limits.js` | A low limit per account and address, and a high one per account | Fixed, API test | 3 |
| ISSUE-45 | Medium | The first admin's password was passed as an environment setting | `server/scripts/bootstrap-admin.js` | Typed by hand and hidden. The script is now `create-staff.js` | Fixed, checked by hand | 3 |
| ISSUE-46 | High | No second factor for administrators | Not built | Choose a method, such as passkeys, and require it for staff | Open, decide before release | 17 |
| ISSUE-47 | Medium | The logo, "Sign in", and cart icon were almost invisible on pages with a dark top | Dark text on a dark background; `Navbar.jsx` | Light menu text until the visitor scrolls | Fixed, browser test | 3 |
| ISSUE-48 | Medium | Accounts saved before Phase 3 cannot sign in | Status names changed; `server/src/models/user.js` | Run `npm --prefix server run db:accounts -- --apply` once | Fixed, needs one command | 3 |

## Issues found in Phases 4 and 5

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-49 | High | Ingredients, recipes, and add-on prices were copied into every kit, so one correction had to be made many times | One embedded structure; `server/src/models/meal-kit.js` | Separate records with one source each | Fixed, integration test | 4 |
| ISSUE-50 | High | Administrators edited recipes as raw JSON | `AdminCataloguePage.jsx` (removed) | Forms with checks, a preview, and a publication checklist | Fixed, browser test | 4 |
| ISSUE-51 | Medium | A product could be published without a recipe, picture, or active category | No complete check | `server/src/services/publication.js`, also after every later edit | Fixed, integration test | 4 |
| ISSUE-52 | Medium | A one-letter typing mistake found nothing, and filters allowed one value each | Text index with whole words | Own search words with spelling candidates, and combined filters | Fixed, integration and browser tests | 5 |
| ISSUE-53 | Medium | With 3,000 generated products, a search took about half a second | The filter counts joined every recipe | A smaller search copy, and counts in one pass. See [measured speed](29-PHASE-05-VERIFICATION.md#measured-speed) | Fixed, measured | 5 |
| ISSUE-54 | Medium | A price could change between looking and adding, without a notice | No product revision | Quotes compare the revision, and the cart shows old and new prices | Fixed, integration and browser tests | 5 |
| ISSUE-55 | Low | A ticked filter jumped back until the results arrived | State came only from the address; `MealKitsPage.jsx` | The choice shows at once | Fixed, browser test | 5 |
| ISSUE-56 | Low | Sorting by lowest price reads every match and sorts in memory | The price depends on stock, so the order has two parts | Fast enough at 3,000 products. Since Phase 6, calculated stock makes it slower: see [measured speed](34-PHASE-06-VERIFICATION.md#measured-speed) | Open | 16 |
| ISSUE-57 | Medium | Seeded meals have no diet type, reviewed allergens, or storage advice. Two have no nutrition, because the source gives no clear amount per serving | The source has none, and nothing was invented | The business supplies verified data in Admin | Open, blocks release | 18 |
| ISSUE-58 | Low | Changes to the catalogue are recorded, but no page shows them | Not built | Audit page | Open | 14 |
| ISSUE-59 | Low | A search for "palk" showed packs instead of Palak Paneer | Equally close words were chosen by the alphabet; `server/src/utils/search-words.js` | The longer shared beginning wins | Fixed, unit test | 5 |
| ISSUE-60 | Low | The seed report called nutrition missing for meals that have it | The check read the wrong values; `publication.js` | It now reads the listed nutrients | Fixed, unit test | 4 |
| ISSUE-61 | Low | On a slow computer, the first wrong field of a form sometimes did not get the focus | The focus moved before the field was enabled again; `AccountForm.jsx`, `use-record-form.jsx` | The focus now follows the enabled field | Fixed, browser test | 5 |

## Issues found in Phase 6

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-62 | Medium | The homepage picture had no price for its meal | It read a field that no longer exists; `src/components/home/Hero.jsx` | It uses the offered serving size and its price | Fixed, browser test | 6 |
| ISSUE-63 | Medium | After packing, a cancelled order returned its kits to stock automatically | Kit counts did not know about packing; `server/src/services/order-inventory.js` | Packed ingredients stay used. Staff record what can be used again | Fixed, integration test | 6 |
| ISSUE-64 | Medium | After the update, nothing can be ordered until ingredient stock is received. Extras without an ingredient list stay unavailable | Finished-kit counts cannot be converted into batches | [Upgrade steps](10-DATABASE-SETUP.md#update-stock-from-an-earlier-version). The publication checklist names such extras | Needs work by staff | 6 |
| ISSUE-65 | Low | With several API processes, menu lists can show stock that is up to five seconds old | The answer is kept in the memory of one process; `server/src/services/stock-view.js` | Product page, cart, and checkout always read current stock. A shared cache can follow | Open | 16 |
| ISSUE-66 | High | A customer could be signed out by leaving a page at the moment the session was renewed. Found by a browser test that failed once in several runs, and present since Phase 3 | The API had replaced the token, but the browser dropped the answer with the new one; `src/lib/auth-client.js` | The renewal request now finishes after the page is left, and the next page waits a little longer for the new cookie. The token rules are unchanged | Fixed, browser test that failed before the fix | 6 |

## Issues found in Phase 7

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-67 | Medium | Carts and wishlists showed the current name, picture, and price of products that had been taken off the menu, so draft content could be seen | Records were read without checking the status; `cart.js`, `wishlist.js` in `server/src/services` | Only the name the customer already knew is shown | Fixed, integration and browser tests | 7 |
| ISSUE-68 | Medium | Two administrators could overwrite each other's coupon changes | The coupon version never rose; `server/src/models/coupon.js` | Checked like all other records, `409` for the second one | Fixed, integration test that failed before the fix | 7 |
| ISSUE-69 | Medium | A guest cart merge could be cut to the available quantity without asking, and only a count of skipped kits remained | Partial merge at sign-in; `server/src/services/cart.js` | A line is added completely or not at all, and refused lines stay in the browser with the reason | Fixed, integration and browser tests | 7 |
| ISSUE-70 | Low | A cart that stays open in front does not show changes from another device until the next focus, action, or reload | No live connection, on purpose; `CartContext.jsx` | Enough for a cart. A wrong overwrite is impossible because of the version | Accepted | 16 |

## Issues found in Phase 8

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-71 | High | On a database without transactions, the failure was reported as an internal error | A second error text of MongoDB was not recognised; `server/src/config/commerce-transaction.js` | Both texts answer `503 TRANSACTIONS_UNAVAILABLE` | Fixed, integration test | 8 |
| ISSUE-72 | Medium | After a delivery window filled up, the list of times could show it as free for up to 30 seconds | A cached answer was reused; `src/lib/catalogue.js`, `SlotPicker.jsx`, `PinCheck.jsx` | Delivery answers are read again whenever the part of the page opens | Fixed, browser test that failed before the fix | 8 |
| ISSUE-73 | Medium | On a desktop, after cancelling a checkout the page stayed scrolled down and showed only the footer | The page was not moved; `src/pages/CheckoutPage.jsx` | Each new state of a checkout is shown from the top | Fixed, browser test | 8 |
| ISSUE-74 | Low | Delivery areas, windows, and a tax setting do not exist yet, so no real customer can check out | Business input | Set up in Admin and in the API settings | Open, blocks release | 18 |

## Issues found in Phase 9

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-75 | High | Ingredients left the stock as a side effect of marking an order packed, with no separate record of who issued them | One status change did two things; `server/src/services/order-lifecycle.js` | Issuing is its own action with its own key, and packing needs it | Fixed, integration and browser tests | 9 |
| ISSUE-76 | Medium | An order kept at most eight status entries inside itself, without the previous status, request, or staff note, so a retried delivery could not be recorded | Embedded history; `server/src/models/order.js` | A separate, append-only history | Fixed, integration test | 9 |
| ISSUE-77 | Medium | A quarantined or recalled batch blocked packing, but the order looked normal until someone tried | Nothing marked the order | The order stops as `fulfillment_exception` with the reason | Fixed, integration and browser tests | 9 |
| ISSUE-78 | Medium | The cancellation rule is a default: customers cancel until the kitchen starts | No business policy yet; `ORDER_CANCEL_CUTOFF_MINUTES` | The business must confirm it and publish it | Open, blocks release | 18 |
| ISSUE-79 | Medium | Customers are not told by email when their order is stopped by a problem | No message text is agreed; `server/src/services/order-records.js` | Status shows on the order page. Messages belong to Phase 15 | Open | 15 |
| ISSUE-80 | Low | Ingredients of a cancelled order that were already issued stay counted as used | By design; food that left the shelf is not assumed usable | Staff correct the batch after checking the food | Accepted | 9 |
| ISSUE-81 | Medium | After ingredients were issued, the admin pages called them "Packed", also while the order was still being prepared | Labels from when packing used the stock; `src/lib/stock-labels.js` and the batch and reservation pages | They now say "Issued" | Fixed, browser test | 9 |

## Issues found in Phase 10

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-82 | High | Cash could be recorded as collected with an empty request: no amount was checked, and no separate record said who received it | The action took only the order version; `server/src/services/order-lifecycle.js` | The exact amount, an operation key, and a permanent collection record | Fixed, integration and browser tests | 10 |
| ISSUE-83 | Medium | The text download called itself a receipt before any money was received | One wording for every order; `server/src/services/order-reads.js` | It is "order details". PDF receipts exist only for received money | Fixed, integration test | 10 |
| ISSUE-84 | Low | A user or session record that is read from the database and then saved fails validation | Mongoose applies a static default to an immutable field while reading; `server/src/models/user.js`, `session.js` | No code saves these records this way. Use a function default when changing them, as `payment.js` does | Open, no user impact today | 17 |
| ISSUE-85 | High | Online payment has never run against Razorpay, so its real behaviour and the needed Content Security Policy domains are not confirmed | No test account was available | Run the [checklist](51-PAYMENT-OPERATIONS.md#test-checklist-with-a-real-test-account) | Open, blocks release | 10 |
| ISSUE-86 | Medium | There is no tax invoice and no credit note | The business has given no tax registration, address, or numbering rules | Decide with an accountant, then build | Open, blocks release | 18 |
| ISSUE-87 | Low | A captured payment with a wrong amount or currency cannot be refunded from FOODBOX | It is not counted as received money; `server/src/services/payment-finalization.js` | Return it in the Razorpay dashboard | Accepted | 10 |
| ISSUE-88 | Low | Cash recorded by mistake cannot be corrected | Collections are permanent | Record the returned money as a refund. A correction action can follow if staff need it | Accepted | 14 |
| ISSUE-89 | Medium | No refund or cancellation policy is published for paid orders, and nothing sends an email about a payment or refund | Business input, and messages belong to Phase 15 | Publish the policy before taking money | Open, blocks release | 18 |

## Issue found during later verification

| ID | Severity | Issue and how to reproduce it | Cause and files | Solution | Status | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| ISSUE-90 | Medium | A checkout could return `RESERVATION_EXPIRED` when its hold expired during order placement, instead of ending the checkout as one timeout | `server/src/services/checkout.js` returned the reservation error after `commitReservation` rejected the expired hold | End the checkout and return `CHECKOUT_ENDED` | Fixed, order integration race test | 8 |

