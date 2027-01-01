# 03. System architecture

This document records the agreed architecture. Statements describe the working tree unless they are marked **Planned** with a roadmap phase. Setup steps are in the [root README](../README.md), and details of the running API are in [09](09-BACKEND-ARCHITECTURE.md).

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | Keep the React 19, Vite, JavaScript, Tailwind CSS, and Framer Motion frontend | It works, and a rewrite adds risk without customer value |
| 2 | One modular monolith: Express, Mongoose, and Zod in `server/` | One team and one database. Stock, slots, and orders must change together |
| 3 | MongoDB Atlas as a replica set | Checkout and session rotation need transactions |
| 4 | REST under `/api/v1` | Breaking changes go to a new version |
| 5 | Cookie sessions with short access tokens and rotating refresh tokens | Tokens stay out of reach of page scripts and can be revoked |
| 6 | Serve the site and API from one origin | Avoids cross-site cookies and simplifies CSRF protection |
| 7 | Integer paise for money, basis points for rates | Avoids floating-point errors |
| 8 | Separate fulfillment and payment status | A delivered order can still be unpaid, and a cancelled one can need a refund |
| 9 | Razorpay **test mode** plus cash on delivery | Planned for Phase 10. No live keys until the Phase 18 audit |
| 10 | No microservices, message broker, or Redis yet | Add one only when measurements show a need |
| 11 | Recipes, ingredients, and add-ons are separate records. A product points to them | One source for food facts and prices. See [20](20-CATALOGUE-ARCHITECTURE.md) |
| 12 | Search with MongoDB indexes, not a search service | Works locally and on Atlas, without a second system. See [25](25-CATALOGUE-SEARCH-ARCHITECTURE.md) |
| 13 | Admin pages are a separate script, loaded after the role check | Customers do not download them |
| 14 | Guest carts live in the browser, signed-in carts in the database | A guest needs no database record or cookie. The API still sets every price. See [35](35-CART-ARCHITECTURE.md) |
| 14 | TanStack Query in the browser for catalogue data | Cancels old requests, keeps results while filters reload, and shares one cache |
| 15 | Ingredient batches are the only stock. Meal availability is calculated from recipes | A count per meal and a count per ingredient would contradict each other. See [30](30-INVENTORY-ARCHITECTURE.md) |
| 16 | Stock is stored as whole thousandths of a gram, millilitre, or piece | Avoids floating-point errors |
| 17 | Overdue holds are released by a job that reads the database | Works after a restart and with several API processes, without a queue service |
| 18 | A checkout session holds stock, a delivery place, and a coupon use together, with one expiry | Payment (Phase 10) needs time to finish without overselling. See [43](43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md) |
| 19 | A PIN code belongs to one active delivery area, enforced by the database | There is never a question which fee or window applies |
| 20 | No tax setting, no checkout | A guessed rate would show a wrong total |

## Overview

```mermaid
flowchart LR
  B[Browser: React app] -->|same origin| V[Static host]
  V -->|/api/v1| A[Express API]
  A --> M[(MongoDB replica set)]
  A --> C[Cloudinary images]
  J[Order and inventory jobs in the API process] --> M
  J --> S[SMTP relay]
  R[Razorpay, planned] -.signed webhook.-> A
```

The live site is a static Vercel build with no API. Until `/api/v1` is routed to an Express host, this version cannot run there. See ISSUE-11 in the [issue register](06-ISSUE-REGISTER.md).

## Request flow

1. Request log with a request ID, security headers, `no-store`, CORS allowlist, and rate limit.
2. JSON bodies only, with a limit of 32 kB. Catalogue editing allows 256 kB, and images 5 MiB.
3. Session check, then role check for `/admin`, then the CSRF and Origin check for changes.
4. Strict Zod validation. Unknown fields are rejected.
5. A service applies the business rules, inside a transaction when several records change.
6. One response format, or a central error handler that hides internal details.

## Modules

| Module | Main files in `server/src` | State |
| --- | --- | --- |
| Identity and sessions | `services/auth-*.js`, `services/google-identity.js`, `services/passwords.js`, `middleware/auth.js` | Built. See [15](15-AUTHENTICATION-ARCHITECTURE.md) |
| Catalogue management | `services/admin-products.js`, `admin-records.js`, `publication.js`, `audit.js` | Built. See [20](20-CATALOGUE-ARCHITECTURE.md) |
| Search and product pages | `services/catalog.js`, `catalog-search.js`, `catalog-facts.js`, `portions.js` | Built. See [25](25-CATALOGUE-SEARCH-ARCHITECTURE.md) |
| Media | `services/media.js` | Built. Not tested with a real Cloudinary account |
| Cart and pricing | `services/cart.js`, `cart-lines.js`, `pricing.js` | Built. See [35](35-CART-ARCHITECTURE.md) and [36](36-PRICING-AND-DISCOUNT-ENGINE.md) |
| Coupons and wishlist | `services/coupon-rules.js`, `coupons.js`, `admin-coupons.js`, `wishlist.js` | Built. See [37](37-WISHLIST-AND-COUPON-MANAGEMENT.md) |
| Addresses | `services/addresses.js` | Built. See [41](41-ADDRESS-AND-DELIVERY-SLOTS.md) |
| Delivery areas and slots | `services/delivery*.js`, `admin-delivery.js`, `slot-holds.js` | Built. See [40](40-DELIVERY-SERVICEABILITY.md) |
| Checkout | `services/checkout.js`, `checkout-holds.js`, `hold-sweep.js` | Built. See [42](42-CHECKOUT-ARCHITECTURE.md) |
| Orders and jobs | `services/order-*.js` | Built |
| Reviews | `services/reviews.js` | Built |
| Ingredient stock | `services/stock-*.js`, `reservations.js`, `availability.js`, `inventory-jobs.js` | Built. See [30](30-INVENTORY-ARCHITECTURE.md) |
| Suppliers | `models/supplier.js`, `services/admin-records.js` | Built. Purchase orders are not planned |
| Online payments and refunds | None | Planned (10) |
| Menus and subscriptions | Models and reads only | Planned (11) |
| Delivery agents | None | Planned (13) |
| Reporting and audit log | Three totals. Catalogue changes are recorded, but no page shows them | Planned (14) |
| Notifications and support | Order emails | Planned (15) |

## Roles

| Role | Access | State |
| --- | --- | --- |
| Guest | Catalogue and a guest cart | Built |
| `CUSTOMER` | Own cart, addresses, wishlist, orders, reviews | Built |
| `ADMIN` | Everything under `/admin` | Built |
| `DELIVERY_AGENT` | Only deliveries assigned to that agent, with the minimum customer details | Accounts and an empty start page built. Assigned deliveries are planned (13) |

Registration and Google sign-in always create a `CUSTOMER`. The role is not accepted as input and cannot be changed later. An operator creates staff accounts from the command line. See the full [permission table](16-AUTHORIZATION-AND-RBAC.md).

## Security design

| Concern | Rule |
| --- | --- |
| Sessions | HttpOnly, `SameSite=Lax` cookies; `Secure` and `__Host-` names in production. Access lasts 15 minutes. A session lasts 7 days, or 30 when the customer chooses to stay signed in. Refresh tokens rotate and are stored only as digests |
| Token theft | Reusing a rotated refresh token after more than 10 seconds ends that device's session |
| Google sign-in | Code flow with state, nonce, and PKCE. Accounts are matched by Google's ID, never by email |
| Passwords | Argon2id, 8 to 128 characters. Changing a password ends every session. See [17](17-ACCOUNT-SECURITY.md) |
| CSRF | `X-CSRF-Token` tied to the session, plus an `Origin` allowlist |
| CORS | Exact configured origins only. HTTPS is required in production |
| Ownership | The signed-in user's ID is part of the database query. Other customers' records return 404 |
| Prices | The browser sends IDs, codes, and quantities. The API calculates every amount |
| Duplicate orders | One order per quote and per `Idempotency-Key`, enforced by unique indexes |
| Payments (planned, 10) | Verify the Razorpay signature and amount on the server. Process each webhook event once. Never trust a success message from the browser |
| Secrets | Host environment only. Never in a `VITE_` variable |
| Browser storage | The colour theme, the last 6 searches, the guest cart, and for up to 30 minutes a meal to save after signing in. No tokens or personal data |
| Coupon codes | One answer for every unusable code, and a pause after 15 of them |
| Security events | Sign-ins, failures, revoked sessions, and refused access are stored for 90 days without contact details |
| Logs | Request ID, route, status, and time. No bodies, cookies, or query strings |

### Rate limits

All API requests share a limit of 300 per minute for each IP address (configurable). Suggestions are limited to 90 per minute, price quotes and cart previews to 120, and cart merges to 20. After 15 unusable coupon codes in 15 minutes, an address must wait. Account actions have [their own limits](17-ACCOUNT-SECURITY.md#limits). IP limits are counted in the memory of one API process, so add a shared or edge limit before running several copies.

## Key flows

### Pricing

```
line     = (serving-size price + add-on price × its quantity) × quantity
subtotal = sum of lines
delivery = area fee (0 above the free-delivery amount) + window surcharge
total    = subtotal − discount + delivery + tax
```

See [27](27-PRODUCT-CUSTOMIZATION-AND-PRICING.md) for the product page and its price quote. There is no default tax setting. The owner must confirm the correct GST treatment before launch.

### Checkout

1. The customer picks an owned address and an open window of its area.
2. `POST /checkout/quote` calculates the total from stored records and returns a fingerprint. It writes nothing.
3. `POST /checkout/sessions` calculates again and, when nothing changed, reserves ingredients, one delivery place, and one coupon use in one transaction, for a limited time.
4. `POST /orders` commits those holds and creates the order, its payment record, and its first history event, queues an email, and empties the cart, once per key and per checkout.

See [42](42-CHECKOUT-ARCHITECTURE.md).

### Order and payment status

The fulfillment states and every allowed change are in the [state machine](46-ORDER-STATE-MACHINE.md). Placement, issuing, and cancellation are transactions, described in [47](47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md).

- An order starts as `confirmed` with cash on delivery. `pending_payment` is kept for online payment.
- Its ingredients are committed when it is placed. They leave the stock once, when an administrator issues them.
- Customers cancel before the kitchen starts. Admins cancel until dispatch, or after a failed delivery, with a reason. Issued ingredients do not return.
- Payment status is separate: `pending_collection`, `authorized`, `captured`, `failed`, `partially_refunded`, `refunded`, `cancelled`.
- Cash is recorded as collected in its own step after delivery.
- Every change writes a permanent history event, which later features read.

## Testing

| Level | Tool | Location |
| --- | --- | --- |
| Prices, filters, product selection, forms, and addresses | `node:test` | `tests/unit` |
| API, models, transactions, and documented replies | `node:test` with a MongoDB replica set | `server/test` |
| Customer and admin journeys | Playwright against the production build and real API | `tests/e2e` |

There is no CI workflow yet. It is planned for Phase 17.
