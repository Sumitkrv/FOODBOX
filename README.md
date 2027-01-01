# FOODBOX

FOODBOX is an Indian meal-kit store. Customers choose a recipe and a serving size, and receive pre-portioned ingredients with cooking steps.

- **Live website:** [foodbox-two.vercel.app](https://foodbox-two.vercel.app/)
- **Repository:** [github.com/Sumitkrv/FOODBOX](https://github.com/Sumitkrv/FOODBOX)

> The live website still runs an older frontend-only demo. The API and the features below run locally and have not been deployed.

## Contents

[Status](#project-status) · [Features](#features) · [Technology](#technology) · [Architecture](#architecture) · [Setup](#setup-on-windows) · [Products](#managing-products) · [Stock](#managing-stock) · [Delivery](#managing-delivery) · [Orders](#managing-orders) · [Payments](#payments) · [Coupons](#managing-coupons) · [Commands](#commands) · [API](#api) · [Testing](#testing) · [Security](#security) · [Troubleshooting](#troubleshooting) · [Roadmap](#roadmap) · [Limitations](#known-limitations)

## Project status

All 18 roadmap phases are implemented in the repository on branch `fullstack-phases-01-18`. A **staging backend** is deployed on Render Free (`https://foodbox-api-34xq.onrender.com`, readiness `200 OK`, connected to MongoDB Atlas `foodbox_staging`), and `vercel.json` is configured locally to proxy `/api/:path*` from the Vercel preview (`https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app`). The production frontend (`https://foodbox-two.vercel.app/`) still serves the older frontend-only demo. Brevo SMTP delivery, Atlas `foodbox_staging` seeding/admin bootstrap, and hosted end-to-end flows are **not yet verified**. Online payment, recurring billing, data exports/closure, live GPS/proof codes/agent COD, private CSV reports, and notification email/push & private support attachments all default to `false`. See [DEPLOYMENT_README.md](DEPLOYMENT_README.md), [release-checklist.md](docs/release-checklist.md), and [phase-18-verification.md](docs/phase-18-verification.md). The project is **not ready for commercial production**.

## Features

### Implemented and verified

Covered by automated tests that ran against a real MongoDB database.

| Area | Features |
| --- | --- |
| Search | Suggestions while typing, small spelling mistakes, ranked results, recent searches on the device |
| Menu | Categories, combined filters with counts, sorting, pages, and an address that can be shared |
| Product page | Serving sizes, extras, ingredient amounts and nutrition for the chosen size, related meals, gallery |
| Pricing | The API confirms every price and asks the customer to accept a changed one |
| Cart | Own page and drawer. Saved in the browser for guests and in the account for customers. Lines can be edited, saved for later, or removed |
| Cart at sign-in | Guest selections join the saved cart once. What does not fit is kept and explained |
| Cart on several devices | The latest cart loads when the page gets the focus, and an old page cannot overwrite a newer cart |
| Cart checks | Prices, offers, and ingredients of the whole cart together. The customer accepts every change |
| Coupons | Percentage or fixed amount, highest discount, smallest amount, products, categories, period, limits, first order |
| Favourite meals | Hearts on cards and product pages, a list in the dashboard, and moving to the cart |
| Availability | Calculated from ingredient stock for each size, extra, and number of kits |
| Accounts | Registration, email verification, sign-in, "Keep me signed in", password reset and change, profile |
| Sessions | List of signed-in devices, sign-out of one or all, renewal that detects stolen tokens |
| Permissions | Customer, admin, and delivery-agent roles, checked by the API for every request |
| Addresses | Saved addresses with labels and one default, in the dashboard and checkout |
| Delivery check | Public PIN code check in the header, product page, cart, and checkout |
| Delivery times | Bookable days and windows with capacity, booking cutoff, and preparation time |
| Checkout | Address, time, and review steps with a server-calculated total, then a timed reservation of ingredients, delivery place, and coupon |
| Placing an order | Cash on delivery or online, once, from a reservation, with a confirmation page |
| Cash on delivery | Switched on for the shop and per delivery area. Recorded once by an administrator with the exact amount |
| Documents | PDF payment receipt, or order summary for unpaid cash orders, from stored records |
| Payment administration | Ledger with search, filters, totals, problem queue, history, and cash refunds |
| Orders | History with filters and pages, details, recorded timeline and tracking, cancel before the kitchen starts, reorder into the cart, payment status, PDF and text download |
| Fulfillment | Preparing, issuing ingredients, packing, dispatch, delivery or failed delivery, cash collection |
| Fulfillment problems | Orders stop when a batch is blocked or staff report a problem, until resumed, given other stock, or cancelled |
| Catalogue management | Products, recipes, ingredients, categories, and add-ons, with drafts, preview, a publication checklist, and archive |
| Ingredient stock | Suppliers, batches with expiry dates, corrections, waste, quarantine and recall, permanent history, value of the stock |
| Reservations | Orders set ingredients aside by earliest expiry. Simultaneous orders cannot oversell |
| Stock alerts | Low stock, early expiry, and expired stock, by limits you set |
| Coupon management | Create, try, activate, change, and archive, with counters from real orders |
| Delivery management | Areas with PIN codes and fees, single and repeated windows, consent before ending open checkouts |
| Order management | Search, filters, sorting, order details with batches and history, and only the actions that are allowed |
| Admin | Review moderation |
| Weekly menus | Rotating draft/scheduled/published/closed/archived menus, immutable published versions, zone precedence, selection deadlines, customer `/weekly-menu` page with honest nutrition/allergen labels |
| Box plans and builder | Versioned plans (`FIXED`, `PER_MEAL`, `PER_SERVING`), `/build-your-box` guided wizard, server-derived integer paise quotes, grouped cart boxes with plan constraints |
| Subscriptions (manual & scheduler) | Explicit consent enrollment, weekly/fortnightly/monthly IST scheduling (month-end & leap-year safe), DB-leased durable job worker, skip/pause/resume/cancel, `/account/subscriptions` dashboard, admin management & real-record figures, ingredient demand forecast |
| Customer account portal | Unified `/account/*` portal with read-only dashboard overview (`/users/me/dashboard`), profile & verified email change with recent reauthentication, paginated payment history & receipts, shopping preferences & rule-based recommendations, marketing consent (default off), security center, and feature-gated data exports & reviewable account closure requests |
| Delivery partner & dispatch | Admin-provisioned delivery agent profiles, atomic assignment/reassignment engine (`/admin/dispatch`), mobile-first `/delivery-agent/*` portal, explicit consent browser GPS tracking (polling-based, off by default), optional HMAC 6-digit delivery codes, failed-delivery exception handling, single-use agent COD collection, and separate `CashHandover` custody ledger |
| Admin control panel & BI | Unified permission-aware `/admin/*` console with deny-by-default `StaffProfile` RBAC, executive KPI dashboard (`/admin`), tabbed real analytics (orders, collections, products, customers, subscriptions, inventory, delivery), live operations exception queue (`/admin/exceptions`), customer restriction & closure review (`/admin/users`), staff provisioning & permission management (`/admin/staff`), feature-gated private CSV reports with formula-injection neutralization (`/admin/reports`), read-only searchable audit log (`/admin/audit`), and versioned allowlisted business settings (`/admin/settings`) |
| Reviews, notifications & support | Verified-purchase reviews (`user + order + mealKit` unique, 90-day delivered window, honest empty ratings, distribution, moderation queue, official replies, deduplicated reports & helpful votes), event-driven notification inbox (`/account/notifications`, cutoff mark-all, optional SSRF-safe Web Push), threaded support tickets (`/account/support/*` & `/admin/support` with strict internal-note separation and optional private WebP attachments), and searchable Help Center (`/help` & `/admin/help`) |
| Security hardening & regression tests | Phase 17 audit ([phase-17-security-audit.md](docs/phase-17-security-audit.md)), fixed `SEC-17-01`–`SEC-17-08` (legacy `/admin/reviews` permission guard, `AuditEvent` enum parity, unconditional proof-of-delivery check, support attachment `jsonOnly` exemption, `queryClient.clear()` on auth changes, `vercel.json` HSTS/`Permissions-Policy`, IPv6/IPv4-mapped SSRF blocking), `0` npm audit vulnerabilities in root & `server/`, and `server/test/security-regression.test.js` (`10/10` passed) |
| Deployment, CI/CD & runbooks | Vercel `/api/:path*` proxy (`vercel.json`), Render Free staging guide ([DEPLOYMENT_README.md](DEPLOYMENT_README.md)), `server/Dockerfile` (`node:20-bookworm-slim`, non-root, `NODE_OPTIONS=--max-old-space-size=384`), `server/scripts/check-smtp.js`, `docker-compose.yml`, `render.yaml`, `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, plus [deployment.md](docs/deployment.md), [operations-runbook.md](docs/operations-runbook.md), and [release-checklist.md](docs/release-checklist.md) |
| Backend foundation | Versioned API, validated settings, structured logs, health checks, clean shutdown, API reference |

### Implemented but not verified

These need outside accounts or a disposable MongoDB replica set that were not available during testing.

- **Online payment & recurring billing with Razorpay:** payment, verification, webhooks, reconciliation, refunds, and Razorpay Subscriptions (`AUTO_RENEWAL`). Tested with `server/test-support/fake-razorpay.js` and unit tests only, never with a Razorpay account. [Payments checklist](docs/51-PAYMENT-OPERATIONS.md#test-checklist-with-a-real-test-account) · [Subscriptions setup](docs/54-SUBSCRIPTION-OPERATIONS.md)
- **Phase 11 MongoDB integration & E2E flows:** require `FOODBOX_TEST_MONGODB_URI` pointing to a disposable MongoDB replica set.

- MongoDB Atlas
- Real email delivery (tests save messages instead of sending them)
- Sign-in with a real Google account (tests use a local stand-in for Google)
- Image uploads to Cloudinary (tests use a local stand-in)
- `/api` routing on Vercel

### Planned

- Tax invoices, which need the business's tax registration and numbering
- Delivery-agent portal, assignment, and location tracking
- Distance-based fees and several kitchens
- Reports, user management, and a page for the audit log
- Ingredient swaps
- Notifications and support tickets

## Technology

| Part | Tools |
| --- | --- |
| Frontend | React 19, Vite 7, JavaScript, Tailwind CSS 4, Framer Motion, React Router 7, TanStack Query 5 |
| API | Node.js, Express 5, Zod 4, Pino, Helmet |
| Database | MongoDB with Mongoose 9 |
| API reference | OpenAPI 3.1 with Swagger UI |
| Accounts | Argon2id, JWT in HttpOnly cookies, OpenID Connect for Google |
| Payments | Razorpay Orders, Checkout, and webhooks, through the REST API |
| Documents | PDFKit with Noto Sans |
| Tests | Node test runner, Playwright |

## Architecture

```mermaid
flowchart LR
  B[Browser: React app] -->|/api/v1| P[Vite proxy in development]
  P --> A[Express API]
  A --> V[Zod validation] --> S[Services] --> M[(MongoDB replica set)]
  S -.optional.-> E[SMTP email]
  S -.optional.-> C[Cloudinary images]
  A -.optional.-> G[Google sign-in]
  S -.optional.-> R[Razorpay]
  R -->|signed webhooks| A
  B -.payment window.-> R
```

The API is one application split into modules. It calculates every price itself and never trusts amounts sent by the browser. See the [backend architecture](docs/09-BACKEND-ARCHITECTURE.md) and the [design decisions](docs/03-SYSTEM-ARCHITECTURE.md).

### Database

The catalogue is made of separate records, so each fact is written once:

```mermaid
erDiagram
  PRODUCT }o--o{ CATEGORY : "is listed in"
  PRODUCT }o--o| RECIPE : "is cooked with"
  PRODUCT ||--|{ SERVING_SIZE : "is sold as"
  PRODUCT }o--o{ ADD_ON : offers
  RECIPE }o--|{ INGREDIENT : "needs amounts of"
  CART ||--o{ CART_LINE : holds
  CART }o--o| COUPON : "tries"
  COUPON ||--o{ COUPON_USE : "is used in"
  ORDER |o--o| COUPON_USE : records
  CART_LINE }o--|| SERVING_SIZE : "is one"
  ORDER ||--|{ ORDER_LINE : "keeps a copy of"
  INGREDIENT ||--o{ STOCK_BATCH : "is stored in"
  SUPPLIER |o--o{ STOCK_BATCH : delivered
  STOCK_BATCH ||--|{ STOCK_MOVEMENT : "is explained by"
  RESERVATION }o--|{ STOCK_BATCH : "sets aside part of"
  ORDER |o--o| RESERVATION : "is packed from"
  DELIVERY_AREA ||--o{ DELIVERY_SLOT : offers
  CHECKOUT_SESSION ||--|| RESERVATION : holds
  CHECKOUT_SESSION }o--|| DELIVERY_SLOT : books
  CHECKOUT_SESSION |o--o| COUPON_USE : holds
  CHECKOUT_SESSION |o--o| ORDER : becomes
  ORDER ||--|{ STATUS_EVENT : records
  ORDER ||--|{ PAYMENT : "is paid through"
  PAYMENT ||--o{ PAYMENT_ATTEMPT : "is tried by"
  PAYMENT ||--o{ PAYMENT_EVENT : records
  PAYMENT ||--o{ REFUND : returns
  PAYMENT |o--o| CASH_COLLECTION : "is received by"
  ORDER ||--o{ DOCUMENT : "is printed as"
```

Other collections hold users, sessions, payments, addresses, reviews, wishlists, pictures, and audit events. Money is stored as whole paise, and stock as whole thousandths of a gram, millilitre, or piece. Orders keep their own copy of prices and addresses, so later catalogue changes never affect them. See the [database design](docs/04-DATABASE-DESIGN.md) and the [catalogue architecture](docs/20-CATALOGUE-ARCHITECTURE.md).

### Search and customization

```mermaid
flowchart LR
  T[Search, filters, and page in the address] --> A[API]
  A --> W[Word index with spelling candidates]
  W --> R[Ranked products and filter counts]
  R --> P[Product page: size, extras, kits]
  P -->|selection + product revision| Q{Quote}
  Q -->|same| C[Cart]
  Q -->|changed| N[Customer accepts the new price]
  N --> C
```

| Topic | Rule |
| --- | --- |
| Search | Every word must match. Exact names come first, then names, categories, and ingredients. Small spelling mistakes are corrected. It is not a full fuzzy search |
| Filters | Category, diet, preferences, allergens to leave out, cooking time, spice, difficulty, servings, price, availability, rating. Values inside a group are alternatives, and all groups must match |
| Allergen filter | Also leaves out meals whose allergens nobody has reviewed. It is a help for choosing, not a safety promise |
| Sorting | Recommended, best match, price, cooking time, newest, rating |
| Pages | 12 meals each. Search, filters, and page are in the address, so a link shows the same choice |
| Price | (serving size + extras per kit) × number of kits. Two servings at ₹498 with one ₹39 extra, two kits: (498 + 39) × 2 = ₹1,074 |
| Amounts | Ingredients and nutrition are scaled from the recipe to the chosen size. Unknown values stay unknown |
| Cart | Different sizes or extras are separate lines. A changed price is shown before checkout |

Search runs inside MongoDB with ordinary indexes, so it works the same on a computer and on Atlas. See [search](docs/25-CATALOGUE-SEARCH-ARCHITECTURE.md), [filters](docs/26-FILTERING-AND-PAGINATION.md), and [pricing](docs/27-PRODUCT-CUSTOMIZATION-AND-PRICING.md).

### Stock and reservations

FOODBOX counts ingredients, not finished kits. The recipe and the chosen extras decide what a kit needs, and the batch that expires first is used first.

```mermaid
stateDiagram-v2
  [*] --> HELD: all ingredients available
  HELD --> COMMITTED: order placed
  HELD --> EXPIRED: time ran out
  HELD --> RELEASED: given up
  HELD --> INVALIDATED: batch blocked
  COMMITTED --> CONSUMED: ingredients issued
  COMMITTED --> RELEASED: order cancelled
```

- Placing an order reserves every ingredient or nothing, in one database transaction.
- The stock on the shelf goes down when an administrator issues the ingredients of an order. Adding to the cart changes nothing.
- An expired, quarantined, or recalled batch is never used. An order that already has such stock is stopped until an administrator decides.
- Missing facts, such as an extra without an ingredient list, mean "not confirmed". They are never guessed.
- Customers never see quantities, suppliers, batches, or costs.

See the [inventory architecture](docs/30-INVENTORY-ARCHITECTURE.md), [batches and expiry](docs/31-STOCK-BATCH-AND-FEFO-DESIGN.md), and [reservations](docs/32-RESERVATION-AND-CONCURRENCY.md).

### Cart, prices, and coupons

```mermaid
flowchart LR
  G[Guest cart in the browser] -->|choices, never prices| V[API: check and price]
  G -->|once, at sign-in| M[API: merge]
  M --> D[(Cart in the account)]
  D --> V
  V --> T[Subtotal − coupon = total]
  T -->|everything valid| C[Checkout]
  T -->|something changed| R[Customer reviews it]
  R --> V
```

| Topic | Rule |
| --- | --- |
| Total | Two servings at ₹498 with one ₹39 extra are ₹537. A 10% coupon takes off ₹53.70, which leaves ₹483.30 |
| Limits | 25 kits per selection and 50 selections. Higher numbers are refused, not cut |
| Stock | All meals in the cart share the same ingredients in the check. Nothing is reserved before the order |
| Browser storage | A guest's choices only. No prices as proof, tokens, or personal data |
| Several devices | Not live. A page loads the latest cart on focus, after a change, and on reload |
| Coupons | One per cart, checked again on every change. Only an order uses one up, and cancelling gives it back |

See [cart](docs/35-CART-ARCHITECTURE.md), [prices and discounts](docs/36-PRICING-AND-DISCOUNT-ENGINE.md), [wishlist and coupons](docs/37-WISHLIST-AND-COUPON-MANAGEMENT.md), and [merging](docs/38-CART-MERGING-AND-CONCURRENCY.md).

### Delivery and checkout

```mermaid
flowchart TD
  C[Cart] --> A[1. Address and PIN check]
  A --> T[2. Delivery day and window]
  T --> R[3. Review: total worked out by the API]
  R -->|one transaction| H[4. Ingredients, place, and coupon held for 15 minutes]
  H -->|cash on delivery| O[Order]
  H -->|pay online| W[Order waits for payment]
  W -->|verified capture| O
  W -->|cancelled or time ran out| F
  H -->|cancelled, expired, or something changed| F[Everything released, cart kept]
```

| Topic | Rule |
| --- | --- |
| Areas | Only areas an administrator activated. A PIN code belongs to one of them |
| Total | Meal kits − coupon + delivery + tax. ₹537.00 − ₹53.70 + ₹49.00 = ₹532.30 with tax-inclusive prices |
| Tax | No default. Checkout stays closed until `CHECKOUT_TAX_MODE` is set |
| Capacity | Counted in orders. The database refuses the place after the last one |
| Time | The server's clock and the Indian calendar decide, not the device |
| Not an order | A reservation ends after 15 minutes. Nothing is charged unless the customer pays |

See [serviceability](docs/40-DELIVERY-SERVICEABILITY.md), [addresses and slots](docs/41-ADDRESS-AND-DELIVERY-SLOTS.md), [checkout](docs/42-CHECKOUT-ARCHITECTURE.md), and [transactions](docs/43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md).

### Orders and fulfillment

```mermaid
flowchart TB
  H[Reserved checkout] -->|POST /orders, one transaction| O[Order: immutable copy of items, prices, address, window]
  O --> P[Payment: pending collection]
  O --> E[History and events, append-only]
  O --> S[Ingredients, delivery place, coupon use: committed]
  C[Customer: view, track, cancel, reorder] --> O
  A[Admin: one action per step] --> O
  J[Background job] -->|blocked batch| O
  E --> M[Email job, outside the transaction]
```

```mermaid
stateDiagram-v2
  [*] --> confirmed
  confirmed --> preparing
  preparing --> packed: ingredients issued, packing confirmed
  packed --> out_for_delivery
  out_for_delivery --> delivered
  out_for_delivery --> delivery_failed
  delivery_failed --> out_for_delivery
  confirmed --> fulfillment_exception
  preparing --> fulfillment_exception
  packed --> fulfillment_exception
  fulfillment_exception --> confirmed: resolved
  fulfillment_exception --> preparing: resolved
  fulfillment_exception --> packed: resolved
  confirmed --> cancelled
  preparing --> cancelled
  packed --> cancelled
  delivery_failed --> cancelled
  fulfillment_exception --> cancelled
  delivered --> [*]
  cancelled --> [*]
```

An online order starts as `pending_payment` and becomes `confirmed` only after the payment is verified. From `pending_payment` it can also be cancelled.

| Topic | Rule |
| --- | --- |
| Placing | The browser sends the checkout, the payment method, and what it accepted. Never an amount. The same key, or the same checkout, gives the same order |
| Transaction | Order, payment, history, stock commitment, delivery place, coupon use, checkout, and cart change together or not at all |
| Payment | Separate from the order status. Cash shows as pending collection until an administrator records it. See [payments](#payments) |
| Stock | Committed when placed. It leaves the stock once, when an administrator issues it. Packing needs that |
| Cancelling | Returns unused ingredients, the coupon use, and the delivery place while the window still takes bookings. Issued ingredients do not return |
| Concurrency | Every change carries the order version and, where needed, an operation key |
| History | Who, when, from, to, and why. Never edited |
| Reorder | Adds what is still available to the cart at today's prices. Places nothing |

See [orders](docs/45-ORDER-MANAGEMENT-ARCHITECTURE.md), [state machine](docs/46-ORDER-STATE-MACHINE.md), [transactions and fulfillment](docs/47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md), and [cancellation and reorder](docs/48-CANCELLATION-AND-REORDER.md).

### Accounts and roles

```mermaid
flowchart LR
  R[Register] --> V[Verify by email] --> L[Sign in]
  G[Google] --> L
  L --> S[Session per device]
  S --> T[15-minute access token]
  T -->|expired| N[Renew: new tokens, old ones stop working]
  N --> T
  S --> O[Sign out, or end it from another device]
```

| | Guest | Customer | Delivery agent | Admin |
| --- | --- | --- | --- | --- |
| Browse and use a cart | Yes | Yes | Yes | Yes |
| Favourite meals | After signing in | Yes | Yes | Yes |
| Own orders, addresses, and account | No | Yes | Yes | Yes |
| Checkout | No | Yes | No | No |
| `/delivery` | No | No | Yes, no deliveries yet | No |
| `/admin` | No | No | No | Yes |

See [authentication](docs/15-AUTHENTICATION-ARCHITECTURE.md) and [roles](docs/16-AUTHORIZATION-AND-RBAC.md).

### Folder structure

```
├── src/                 Frontend
│   ├── components/      Shared interface parts
│   ├── context/         Sign-in, cart, wishlist, and theme state
│   ├── layouts/         Admin layout
│   ├── lib/             API client, pricing, and helpers
│   └── pages/           One file per screen
├── server/
│   ├── src/             API: config, docs, middleware, models, routes, services, validators
│   ├── scripts/         Database setup, seed, conversions, and staff accounts
│   ├── test/            API tests
│   └── test-support/    Helpers for the tests
├── tests/               Frontend unit tests and browser tests
├── docs/                Architecture, API contract, issues, and roadmap
└── public/              Images
```

## Setup on Windows

Use PowerShell. You need:

- [Node.js](https://nodejs.org/) 24 LTS. Versions 20.19 and 22.12 or later also work.
- [MongoDB Community Server](https://www.mongodb.com/try/download/community), or a [MongoDB Atlas](https://www.mongodb.com/atlas) cluster.
- Google Chrome, for the browser tests only.

### 1. Install

```powershell
git clone https://github.com/Sumitkrv/FOODBOX.git
cd FOODBOX
npm install
npm --prefix server install
Copy-Item server/.env.example server/.env
```

The frontend works without a settings file. Copy `.env.example` to `.env` only to change its defaults.

### 2. Start a database

Accounts, stock, and checkout need a MongoDB **replica set**. Choose one option.

**Option A: MongoDB on this computer.** Open a second PowerShell window and leave it running. Change `8.3` to your installed version.

```powershell
New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\foodbox-mongo"
& "C:\Program Files\MongoDB\Server\8.3\bin\mongod.exe" --port 27018 --bind_ip 127.0.0.1 --replSet rs0 --dbpath "$env:LOCALAPPDATA\foodbox-mongo"
```

Port 27018 avoids the MongoDB service that Windows may already run on 27017. Set these values in `server/.env`:

```ini
MONGODB_URI=mongodb://127.0.0.1:27018/?replicaSet=rs0
MONGODB_DB_NAME=foodbox_dev
```

Then run this once, in the first window:

```powershell
npm --prefix server run db:init-local
```

**Option B: MongoDB Atlas.** Create a database user, allow your IP address, and copy the connection string from **Connect > Drivers** into `server/.env`:

```ini
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster-address>/
MONGODB_DB_NAME=foodbox_dev
```

### 3. Turn on accounts

Accounts, carts, and checkout stay off until these values are set. Create a secret:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

```ini
AUTH_SECRET=<paste the generated value>
APP_ORIGIN=http://localhost:5173
AUTH_EMAIL_MODE=preview
CHECKOUT_TAX_MODE=inclusive
ORDER_COD_ENABLED=true
```

`CHECKOUT_TAX_MODE` says whether your prices already contain tax (`inclusive`) or tax is added (`additional`, which also needs the two rates). It has no default, and checkout stays closed without it. See [tax](docs/40-DELIVERY-SERVICEABILITY.md#tax).

`ORDER_COD_ENABLED=true` offers cash on delivery. It is off by default, and no order can be placed while no way to pay is on. Online payment needs a Razorpay test account: see [payments](#payments).

New customers must verify their email. With `preview`, no email is sent. Each one is saved in `server/.mail`, where you can open it and use its link. See [email and Google setup](docs/18-OAUTH-AND-EMAIL-SETUP.md) for real accounts.

If your database has accounts from before Phase 3, [update them once](docs/10-DATABASE-SETUP.md#update-accounts-from-an-earlier-version).

### 4. Add demo products

```powershell
npm --prefix server run db:indexes
npm run seed:dev -- --publish-demo
```

You can run the seed again safely. It adds missing records and never changes or deletes existing ones. Without `--publish-demo`, products are added as hidden drafts. It refuses to run in production.

New products have **no stock**. Create an administrator. The command asks for the name, email, and password, and has no default:

```powershell
npm --prefix server run admin:bootstrap
```

Then receive ingredients under **Admin > Inventory > Add stock** and [set up delivery](#managing-delivery). To try the shop quickly, add made-up stock and a made-up delivery area (PIN codes 999001 and 999002) instead. Both are labelled as test data and refused in production:

```powershell
npm --prefix server run seed:inventory
npm --prefix server run seed:delivery
```

Add your own meals under **Admin > Products**.

To upload pictures, [connect Cloudinary](docs/22-MEDIA-UPLOAD-SETUP.md). Without it, the forms accept pictures from the `public/` folder.

**Database from before Phase 8?** Old delivery slots need [one conversion](docs/10-DATABASE-SETUP.md#update-delivery-slots-from-an-earlier-version).

**Database from before Phase 6?** Finished kits are no longer counted. [Update the stock once](docs/10-DATABASE-SETUP.md#update-stock-from-an-earlier-version). Until ingredients are received, nothing can be ordered.

**Database from before Phase 4?** The catalogue needs one conversion. The first command only shows what would change. Read the [migration guide](docs/23-CATALOGUE-MIGRATION-GUIDE.md) and make a backup before the second.

```powershell
npm --prefix server run db:catalog
npm --prefix server run db:catalog -- --apply
```

### 5. Run

```powershell
npm run dev:all
```

| Address | What it is |
| --- | --- |
| `http://localhost:5173` | Website |
| `http://localhost:5173/api/docs` | API reference |
| `http://127.0.0.1:4000/api/v1/health` | API state |

Use `npm run dev:client` or `npm run dev:server` to run only one of them.

## Managing products

Sign in as an administrator and open **Admin**.

1. **Categories:** create and activate at least one.
2. **Ingredients:** add each one with its unit and allergens.
3. **Recipes:** choose ingredients with amounts, write the steps, and set diet, times, and nutrition per serving.
4. **Add-ons:** set the price, the largest quantity per kit, and the ingredients. An add-on without ingredients cannot be ordered.
5. **Products > New product:** choose the recipe, add pictures, sizes with prices, and add-ons. Save the draft.
6. **Preview** it. The checklist under **Publishing** shows what is missing. Then **Publish**.
7. **Inventory:** receive the ingredients.

| Topic | Rule |
| --- | --- |
| Lifecycle | Draft → published → draft or archived. Customers see only published products |
| Edits | A change that would make a published product incomplete is refused. So is a change based on an outdated version |
| Records in use | A recipe or ingredient that a published product needs cannot be archived |
| Deleting | Nothing is deleted. Archived records can be restored |
| Prices | Rupees with up to two decimals in the forms, whole paise in the database. Each size has its own price |
| Pictures | JPEG, PNG, or WebP up to 5 MiB. The API checks the content and stores a smaller WebP |

See the [catalogue architecture](docs/20-CATALOGUE-ARCHITECTURE.md) and [every field and limit](docs/21-PRODUCT-AND-RECIPE-MODELS.md).

## Managing stock

Open **Admin > Inventory**.

1. **Ingredients:** set the low-stock limit, reorder level, and warning days before expiry. FOODBOX suggests no values.
2. **Suppliers:** add who delivers. Only administrators see contact details.
3. **Add stock:** enter each delivery with its quantity and the expiry date from the package.
4. **Batches:** correct a count, record waste, or put a batch in quarantine. Every change needs a reason and stays in the history.
5. **Reservations:** tick **Needs a decision** to find orders whose batch was blocked. Use other stock, or cancel the order.
6. **Alerts:** see what is low, expires soon, or has expired.

| Topic | Rule |
| --- | --- |
| Expiry | Needed for every batch, unless the ingredient is recorded as non-expiring with a source |
| Reserved stock | Cannot be corrected away or thrown away until its orders have other stock |
| Cancelled after issuing | Ingredients do not return by themselves. Record what you can still use |
| Value | Uses the cost of each delivery. If a cost is missing, the total is marked as incomplete |
| Stock check | Compares balances, history, and reservations. It reports differences and repairs nothing |

See the [guide for daily work](docs/33-SUPPLIER-AND-STOCK-OPERATIONS.md).

## Managing delivery

1. **Admin > Delivery Areas > New delivery area:** enter the PIN codes, fee, preparation time, and delivery days. Optionally a smallest order and a free-delivery amount. Then **Activate**. The project contains no areas.
2. **Admin > Delivery Slots:** add one window, or **Create slots for many days**. Enter the capacity in orders and when bookings close.
3. Switching something off while customers are checking out asks for your confirmation first.

See [areas and fees](docs/40-DELIVERY-SERVICEABILITY.md) and [slots](docs/41-ADDRESS-AND-DELIVERY-SLOTS.md).

## Managing orders

Open **Admin > Orders**. Search by reference, email, phone number, or name, and filter by status, payment, or date. Each order shows only the actions that are possible now.

1. **Start preparation.**
2. **Issue ingredients.** The stock goes down. This cannot be undone.
3. **Confirm packing.**
4. **Record dispatch**, then **Record delivery** or **Record failed delivery**.
5. **Record cash collected** after a delivery, with the exact amount and an optional reference.

**Admin > Payments** shows totals, every payment, those that need attention, and refunds.

An order marked **Needs attention** is stopped. Read why, then **Resume order**, **Use other stock**, or **Cancel order**. Nothing on these pages shows as done until the API confirms it.

## Payments

Two ways to pay, each off until you turn it on.

| Way | Turn on | Confirms the order |
| --- | --- | --- |
| Cash on delivery | `ORDER_COD_ENABLED=true` | At once. Cash is recorded after delivery |
| Online (Razorpay) | `PAYMENTS_ONLINE_ENABLED=true` and three Razorpay values | Only after the money is captured and verified |

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant R as Razorpay
  B->>A: start payment for the held checkout
  A->>R: create order for the server's amount
  B->>R: pay in Razorpay's window
  B->>A: payment ID and signature
  A->>R: read the payment
  A-->>B: confirmed, or still pending
  R-->>A: webhook, applied once
```

**Set up Test Mode** (no real money):

1. Create test mode API keys in the Razorpay dashboard.
2. In `server/.env`, set `PAYMENTS_ONLINE_ENABLED=true`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and a `RAZORPAY_WEBHOOK_SECRET` that you choose.
3. Run `npm --prefix server run db:indexes` and restart the API.
4. For webhooks, give Razorpay a public address for `/api/v1/payments/razorpay/webhook` with the same secret. `localhost` cannot receive them.

Outside production the API refuses live keys. The full [setup and checklist](docs/51-PAYMENT-OPERATIONS.md) also covers daily work.

| Payment status | Meaning |
| --- | --- |
| Pending payment, Authorized | Not paid yet. An authorized payment waits for its capture |
| Paid | Captured and verified |
| Pending collection, Cash received | Cash on delivery |
| Failed, Cancelled | No money received |
| Refund pending, Partially refunded, Refunded | Money returned or on its way |
| Being checked | Amount or currency did not match. A person has to look |

| Topic | Rule |
| --- | --- |
| Amount | Always worked out by the API, in paise. No partial payment |
| Verification | Signature, then the payment is read from Razorpay. Verification, webhooks, and checks share one finalization |
| Late payment | Recorded and flagged for a refund. The order is not confirmed again, and nothing is refunded by itself |
| Reconciliation | Unsettled payments and refunds are checked in the background with growing waits, also after a restart |
| Refunds | By an administrator, with amount, reason, and confirmation. Never more than was received |
| Documents | Payment receipt or order summary. **No tax invoice** |
| Card and UPI details | Entered only in Razorpay's window |

See the [payment architecture](docs/50-PAYMENT-ARCHITECTURE.md).

## Managing coupons

Open **Admin > Coupons**. The project contains no coupons.

1. **New coupon:** enter the code, the discount in percent or rupees, and the period in India time.
2. Try an amount in the form to see the discount.
3. Choose products or categories, or leave both empty for all meals.
4. Set limits if needed, and create it. It stays inactive until you press **Activate**.

The code cannot be changed later. Archive a coupon that is no longer needed. It stays in the records of past orders. See the [rules](docs/37-WISHLIST-AND-COUPON-MANAGEMENT.md).

## Commands

Run these from the repository root.

| Command | Purpose |
| --- | --- |
| `npm run dev`, `npm run dev:client` | Start the website |
| `npm run dev:server` | Start the API and restart it on changes |
| `npm run dev:all` | Start both |
| `npm run build`, `npm run preview` | Build the website and view the result |
| `npm run lint` | Check code style |
| `npm test` | Frontend unit tests |
| `npm run test:server` | API tests |
| `npm run test:e2e` | Browser tests |
| `npm run seed:dev` | Add demo products as drafts |
| `npm --prefix server run admin:bootstrap` | Create an administrator |
| `npm --prefix server run agent:create` | Create a delivery-agent account |
| `npm --prefix server run db:catalog` | Preview the conversion of an older catalogue |
| `npm --prefix server run db:inventory` | Preview the update from finished-kit stock |
| `npm --prefix server run inventory:check` | Check the stock records |
| `npm --prefix server run delivery:check` | Check delivery slots and open checkouts |
| `npm --prefix server run db:delivery` | Preview the conversion of older delivery slots |
| `npm --prefix server run seed:delivery` | Add a made-up delivery area for development |
| `npm --prefix server run seed:inventory` | Add made-up stock for development |
| `npm --prefix server run media:clean` | List pictures that nothing uses |
| `npm --prefix server run measure:catalogue` | Time the catalogue and inventory with generated records |
| `npm run start:server` | Start the API with production checks |

## API

Every address starts with `/api/v1`. In development, `/api/docs` lists each route with its inputs, replies, and errors. The same reference is at `/api/openapi.json`. Both are off in production.

| Group | Routes | Access |
| --- | --- | --- |
| Health | `/health`, `/health/live`, `/health/ready` | Public |
| Catalogue | `/categories`, `/products`, `/products/suggestions`, `/products/:slug/quote`, `/products/:slug/availability`, `/plans` | Public |
| Accounts | `/auth/*`, `/users/me` | Mixed |
| Cart | `/cart/preview` | Public |
| Cart | `/cart`, `/cart/items`, `/cart/merge`, `/cart/coupon` | Signed in |
| Delivery | `/delivery/serviceability`, `/delivery/slots` | Public |
| Customer | `/users/me/addresses`, `/wishlist`, `/subscriptions` | Signed in |
| Checkout | `/checkout/quote`, `/checkout/sessions` | Customer |
| Payments | `/checkout/sessions/:id/payment-attempts`, `/payments/razorpay/verify` | Customer |
| Payments | `/orders/:number/payment`, `/orders/:number/invoice` | Owner |
| Payments | `/payments/razorpay/webhook` | Razorpay signature |
| Payment management | `/admin/payments`, `/summary`, `/:id`, `/:id/reconcile`, `/:id/refunds`, `/admin/orders/:number/invoice` | Admin |
| Orders | `POST /orders` (place) | Customer |
| Orders | `/orders`, `/orders/:number`, `/timeline`, `/receipt`, `/cancel`, `/reorder` | Owner |
| Order management | `/admin/orders`, `/admin/orders/:number`, `/transition`, `/issue-inventory`, `/cancel`, `/resolve-exception`, `/cod-collection` | Admin |
| Administration | `/admin/products`, `/admin/recipes`, `/admin/ingredients`, `/admin/categories`, `/admin/add-ons`, `/admin/media`, and more | Admin |
| Inventory | `/admin/inventory/*`, `/admin/suppliers` | Admin |
| Delivery management | `/admin/delivery-zones`, `/admin/delivery-slots` | Admin |

```json
{ "success": true, "message": "Service is operational.", "data": { "status": "ok", "database": "connected" }, "requestId": "…" }
```

**Example: price a selection.** `POST /api/v1/products/palak-paneer/quote`. The request has no price, because the API works it out.

```json
{ "variantId": "KIT-PALAK-PANEER-2", "quantity": 2, "addOns": [{ "addOnId": "extra-roti", "quantity": 1 }], "productRevision": "e7e5570b432e9411" }
```

Part of the reply:

```json
{ "success": true, "data": { "totalServings": 4, "currency": "INR", "baseMinor": 49800, "addOnsMinor": 3900, "kitMinor": 53700, "subtotalMinor": 107400, "canOrder": true } }
```

If the product changed since the page was opened, the reply is `409 PRODUCT_CHANGED`.

**Example: can it be made now?** `POST /api/v1/products/palak-paneer/availability` with the same body. It reserves nothing and gives no quantities.

```json
{ "success": true, "data": { "available": false, "state": "UNAVAILABLE", "reason": "QUANTITY", "message": "This many kits cannot be prepared right now. Choose fewer.", "checkedAt": "…" } }
```

**Example: price a cart.** `POST /api/v1/cart/preview`. It saves nothing and reserves nothing. `ref` is any name for the line.

```json
{ "items": [{ "ref": "1", "productId": "<product id>", "variantId": "KIT-PALAK-PANEER-2", "quantity": 1, "addOns": [{ "addOnId": "extra-roti", "quantity": 1 }] }], "couponCode": "<code>" }
```

Part of the reply, with a coupon for 10%:

```json
{ "success": true, "data": { "pricing": { "currency": "INR", "subtotalMinor": 53700, "discountMinor": 5370, "totalMinor": 48330 }, "canCheckout": true } }
```

**Example: suggestions.** `GET /api/v1/products/suggestions?q=palak` returns `products` and `categories` with their names and address names.

**Example: check a PIN code.** `GET /api/v1/delivery/serviceability?pincode=999001`, with the made-up area. Part of the reply:

```json
{ "success": true, "data": { "pincode": "999001", "status": "SERVICEABLE", "city": "Testville", "delivery": { "feeMinor": 4900, "minimumSubtotalMinor": 0, "freeFromMinor": 150000 }, "slotsAvailable": true } }
```

**Example: the total before reserving.** `POST /api/v1/checkout/quote` with `addressId`, `slotId`, and the cart `version`. No amounts are sent.

```json
{ "success": true, "data": { "pricing": { "currency": "INR", "subtotalMinor": 53700, "discountMinor": 5370, "deliveryMinor": 4900, "taxMinor": 0, "totalMinor": 53230, "taxMode": "inclusive" }, "holdSeconds": 900, "fingerprint": "…" } }
```

**Example: place the order.** `POST /api/v1/orders` with an `Idempotency-Key` header, for a reserved checkout. No amounts are sent.

```json
{ "checkoutSessionId": "<checkout id>", "paymentMethod": "cod", "fingerprint": "<fingerprint of the checkout>" }
```

Part of the reply:

```json
{ "success": true, "data": { "orderNumber": "FBX-<32 characters>", "status": "confirmed", "paymentStatus": "pending_collection" } }
```

**Example: record cash.** `POST /api/v1/admin/orders/:number/cod-collection` with an `Idempotency-Key`:

```json
{ "amountMinor": 58600, "reference": "BOOK-7" }
```

See the [API contract](docs/05-API-CONTRACT.md) for the rules and the [API documentation guide](docs/12-API-DOCUMENTATION.md) for how to use and extend the reference.

## Testing

```powershell
npm run lint
npm test
$env:FOODBOX_TEST_MONGODB_URI = "mongodb://127.0.0.1:27018/?replicaSet=rs0"
npm run test:server
npm run test:e2e
```

Without `FOODBOX_TEST_MONGODB_URI`, database tests are skipped. Tests create and delete their own databases, whose names start with `foodbox_`. **Never point this setting at a server that holds real data.** See the [testing guide](docs/13-TESTING-GUIDE.md) and the [latest results](docs/52-PHASE-10-VERIFICATION.md).

## Security

- Sign-in tokens are kept in HttpOnly cookies, never in browser storage.
- Passwords have at least 8 characters and are stored with Argon2id.
- Every change needs a CSRF token and an allowed website address.
- Admin rights and record ownership are checked by the API.
- Inputs are validated, and unknown fields are refused.
- Catalogue and stock changes record who changed what. Drafts, suppliers, and costs never reach public pages.
- The saved cart is reachable only with its owner's session. Signing out removes it from the page.
- Unusable coupon codes all get the same answer, and guessing is slowed down.
- Addresses are read only by their owner and never stored in the browser. Only a PIN code is remembered there.
- Amounts from the browser are refused. Reservations and orders are made in transactions.
- Order history cannot be edited. Customers never see batches or staff notes.
- Requests are limited by size and by rate.
- Logs hide passwords, tokens, cookies, contact details, and payment secrets and signatures.
- Payment secrets stay on the server. A confirmation from the browser is checked against Razorpay before anything is confirmed.
- Webhooks are accepted only with a valid signature, and each one counts once.

Administrators have no second factor yet. See the [known gaps](docs/17-ACCOUNT-SECURITY.md#known-gaps).

Never commit `server/.env`. Git ignores it already.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| "We couldn't reach FOODBOX" on the website | Start the API with `npm run dev:server` |
| `DATABASE_UNAVAILABLE` | Start MongoDB and check `MONGODB_URI` |
| "Authentication requires a MongoDB replica set" | Follow step 2, or use Atlas |
| `AUTH_UNAVAILABLE` | Set `AUTH_SECRET` and `APP_ORIGIN` |
| `EMAIL_UNAVAILABLE` when registering | Set `AUTH_EMAIL_MODE=preview` |
| No verification email | With `preview`, look in `server/.mail` |
| An older account cannot sign in | [Update accounts](docs/10-DATABASE-SETUP.md#update-accounts-from-an-earlier-version) |
| No Google button | Set the [Google values](docs/18-OAUTH-AND-EMAIL-SETUP.md#google) |
| `ORIGIN_FORBIDDEN` | Open the website at the exact address in `APP_ORIGIN` |
| "The API port is already in use" | Change `PORT` in `server/.env`, and set `FOODBOX_API_TARGET` in `.env` to match |
| The menu is empty | Seed with `--publish-demo`. For an older database, run the conversion in step 4 |
| A product cannot be published | Open it in Admin. The checklist under **Publishing** shows what is missing |
| "Uploads are off" in a product form | Set the [Cloudinary values](docs/22-MEDIA-UPLOAD-SETUP.md) |
| Every product is out of stock | Receive ingredients under **Admin > Inventory > Add stock**. Expired batches do not count |
| A meal or extra is "not confirmed" | Add the missing ingredients to its recipe or add-on |
| An order is **Needs attention** (`BATCH_BLOCKED`) | Open the order and choose **Use other stock** or **Cancel order**. Receive stock first if there is not enough |
| "Confirm packing" is missing | Issue the ingredients first |
| `ORDER_CHANGED` | Someone else changed the order. Refresh it |
| "No way to pay is available" (`PAYMENT_METHOD_UNAVAILABLE`) | Set `ORDER_COD_ENABLED=true`, or set up [online payment](#payments), and restart the API |
| The API stops with a `RAZORPAY_*` message | Set all three values, with a `rzp_test_` key outside production, or set `PAYMENTS_ONLINE_ENABLED=false` |
| The payment window does not open | Allow `checkout.razorpay.com` in your content blocker |
| Paid, but the order still waits | **Admin > Payments**, open it, and **Check with the gateway** |
| "Review your selections first" in the cart | Each marked meal says what changed. Accept, edit, or remove it |
| "Checkout is not open yet" (`CHECKOUT_NOT_CONFIGURED`) | Set `CHECKOUT_TAX_MODE` in `server/.env` and restart the API |
| Every PIN code is "not delivered" | Create **and activate** an area in **Admin > Delivery Areas** |
| No delivery day can be chosen | Add windows in **Admin > Delivery Slots**. Check their booking cutoff |
| A coupon "cannot be used" | Check in **Admin > Coupons** that it is **Running**. New coupons are inactive |
| After an update, a new collection has no indexes | Run `npm --prefix server run db:indexes` |
| `TRANSACTIONS_UNAVAILABLE` | The database is not a replica set. Follow step 2 |

## Roadmap

| Phases | Focus | State |
| --- | --- | --- |
| 1–3 | Audit, backend foundation, and accounts | Complete |
| 4–5 | Catalogue management, search, and customization | Complete |
| 6 | Ingredient stock, expiry, and reservations | Complete |
| 7 | Cart, prices, favourites, and coupons | Complete |
| 8 | Delivery areas, slots, and checkout | Complete |
| 9 | Order lifecycle and fulfillment | Complete |
| 10 | Payments, refunds, and receipts | Built. Razorpay not yet verified with an account |
| 11 | Weekly menus, meal boxes, subscriptions, and forecasting | Built. Unit-tested; Razorpay & replica-set E2E pending |
| 12 | Customer account portal, preferences, security, and privacy | Built. Unit-tested; replica-set E2E & SMTP pending |
| 13 | Delivery partner portal, dispatch, tracking, and cash custody | Built. Unit-tested; replica-set E2E, WebSockets & maps pending |
| 14 | Admin control panel, granular RBAC, BI analytics, and CSV reports | Built. Unit-tested; replica-set E2E pending |
| 15 | Verified reviews, notifications, support tickets, and Help Center | Built. Unit-tested; replica-set E2E, SMTP & push pending |
| 16 | Design system, WCAG 2.2 AA polish, SEO, JSON-LD & code splitting | Built. Initial JS −36.4%; Lighthouse/E2E pending live DB |
| 17 | Security audit, hardening, dependency fixes & regression tests | Locally hardened (`SEC-17-01`–`SEC-17-08`, `0` npm audit vulns). Live `rs0` verification completed in Phase 18 |
| 18 | Deployment configs, Docker/Compose, Render, CI/CD, runbooks & `rs0` verification | Repo artifacts & local `rs0` checks verified. Docker build, staging/prod deploy, Razorpay & E2E pending owner access |

See the [full roadmap](docs/07-IMPLEMENTATION-ROADMAP.md).

## Known limitations

- The API has no hosting yet, so the new version cannot replace the live website.
- Online payment has not been run against a Razorpay account. It must pass the [test checklist](docs/51-PAYMENT-OPERATIONS.md#test-checklist-with-a-real-test-account) before release.
- There are no tax invoices and no credit notes. Refunds are listed on the payment receipt.
- A payment with a wrong amount or currency has to be returned in the Razorpay dashboard.
- Cash recorded by mistake cannot be edited. Record the returned money as a refund.
- PDF text covers Latin and Devanagari letters. Other scripts may not print.
- Customers get no email about payments or refunds.
- No delivery agents are assigned, and there is no location tracking or arrival estimate. An administrator records dispatch and delivery.
- The cancellation rule (until the kitchen starts) is a default. The business must confirm its policy.
- Cancelling an order after its ingredients were issued does not return them. Staff count the batch.
- Customers are told about changes by email only, and not about fulfillment problems.
- The business must enter its real delivery areas, windows, capacity, and tax rules. None are included.
- One kitchen is assumed. Delivery fees are per area, with an optional surcharge per window, not by distance.
- Demo meals have no diet type, allergen, or storage details, and their nutrition and recipes are not verified. The website says so instead of guessing.
- The business must enter real stock, suppliers, stock limits, and ingredient lists for extras. The three demo extras have no such list, so they cannot be ordered yet.
- Stock is for one kitchen. There are no purchase orders, and ingredients are not replaced by others automatically.
- With several API copies, menu lists can show stock that is up to five seconds old. The cart and checkout always use current stock.
- The cart shows prices without delivery and tax, which the checkout adds. The business must confirm its GST rules before launch.
- One coupon per cart. There are no automatic offers, and no reports beyond the counters.
- Changes on another device appear when a page gets the focus, not live. An open checkout page also checks once a minute.
- Contact details, licence numbers, and reviewed policies are missing.
- Rate limits are counted separately in each running copy of the API.
- All customer pages load as one large file, and some pictures are large.

See the [issue register](docs/06-ISSUE-REGISTER.md) for every open item.

## Documentation

| Topic | Document |
| --- | --- |
| Audit and market research | [01](docs/01-REPOSITORY-AUDIT.md), [02](docs/02-COMPETITOR-ANALYSIS.md) |
| Architecture, database, and API | [03](docs/03-SYSTEM-ARCHITECTURE.md), [04](docs/04-DATABASE-DESIGN.md), [05](docs/05-API-CONTRACT.md), [09](docs/09-BACKEND-ARCHITECTURE.md) |
| Catalogue | [20](docs/20-CATALOGUE-ARCHITECTURE.md), [21](docs/21-PRODUCT-AND-RECIPE-MODELS.md), [22](docs/22-MEDIA-UPLOAD-SETUP.md), [23](docs/23-CATALOGUE-MIGRATION-GUIDE.md) |
| Search and product pages | [25](docs/25-CATALOGUE-SEARCH-ARCHITECTURE.md), [26](docs/26-FILTERING-AND-PAGINATION.md), [27](docs/27-PRODUCT-CUSTOMIZATION-AND-PRICING.md), [28](docs/28-CUSTOMER-CATALOGUE-UX.md) |
| Inventory | [30](docs/30-INVENTORY-ARCHITECTURE.md), [31](docs/31-STOCK-BATCH-AND-FEFO-DESIGN.md), [32](docs/32-RESERVATION-AND-CONCURRENCY.md), [33](docs/33-SUPPLIER-AND-STOCK-OPERATIONS.md) |
| Cart, prices, coupons | [35](docs/35-CART-ARCHITECTURE.md), [36](docs/36-PRICING-AND-DISCOUNT-ENGINE.md), [37](docs/37-WISHLIST-AND-COUPON-MANAGEMENT.md), [38](docs/38-CART-MERGING-AND-CONCURRENCY.md) |
| Delivery and checkout | [40](docs/40-DELIVERY-SERVICEABILITY.md), [41](docs/41-ADDRESS-AND-DELIVERY-SLOTS.md), [42](docs/42-CHECKOUT-ARCHITECTURE.md), [43](docs/43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md) |
| Orders | [45](docs/45-ORDER-MANAGEMENT-ARCHITECTURE.md), [46](docs/46-ORDER-STATE-MACHINE.md), [47](docs/47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md), [48](docs/48-CANCELLATION-AND-REORDER.md) |
| Payments | [50](docs/50-PAYMENT-ARCHITECTURE.md), [51](docs/51-PAYMENT-OPERATIONS.md) |
| Menus and subscriptions | [53](docs/53-SUBSCRIPTION-ARCHITECTURE.md), [54](docs/54-SUBSCRIPTION-OPERATIONS.md) |
| Customer account portal | [55](docs/55-ACCOUNT-PORTAL.md) |
| Delivery dispatch & tracking | [56](docs/56-DELIVERY-DISPATCH-AND-TRACKING.md) |
| Admin control panel & BI | [57](docs/57-ADMIN-CONTROL-PANEL.md) |
| Reviews, notifications & support | [58](docs/58-REVIEWS-NOTIFICATIONS-SUPPORT.md) |
| Phase 16 verification | [phase-16-verification.md](docs/phase-16-verification.md) |
| Phase 17 security audit & verification | [phase-17-security-audit.md](docs/phase-17-security-audit.md), [phase-17-verification.md](docs/phase-17-verification.md) |
| Cloud staging deployment guide | [DEPLOYMENT_README.md](DEPLOYMENT_README.md) |
| Deployment, CI/CD & operations (Phase 18) | [deployment.md](docs/deployment.md), [operations-runbook.md](docs/operations-runbook.md), [release-checklist.md](docs/release-checklist.md), [phase-18-verification.md](docs/phase-18-verification.md) |
| Issues and roadmap | [06](docs/06-ISSUE-REGISTER.md), [07](docs/07-IMPLEMENTATION-ROADMAP.md) |
| Accounts and security | [15](docs/15-AUTHENTICATION-ARCHITECTURE.md), [16](docs/16-AUTHORIZATION-AND-RBAC.md), [17](docs/17-ACCOUNT-SECURITY.md), [18](docs/18-OAUTH-AND-EMAIL-SETUP.md) |
| Setup and testing | [10](docs/10-DATABASE-SETUP.md), [11](docs/11-ENVIRONMENT-CONFIGURATION.md), [12](docs/12-API-DOCUMENTATION.md), [13](docs/13-TESTING-GUIDE.md) |
| Test results | [08](docs/08-PHASE-01-VERIFICATION.md), [14](docs/14-PHASE-02-VERIFICATION.md), [19](docs/19-PHASE-03-VERIFICATION.md), [24](docs/24-PHASE-04-VERIFICATION.md), [29](docs/29-PHASE-05-VERIFICATION.md), [34](docs/34-PHASE-06-VERIFICATION.md), [39](docs/39-PHASE-07-VERIFICATION.md), [44](docs/44-PHASE-08-VERIFICATION.md), [49](docs/49-PHASE-09-VERIFICATION.md), [52](docs/52-PHASE-10-VERIFICATION.md) |
| API details | [Server README](server/README.md) |

## Author and license

Created by Sumit Kumar Verma ([@Sumitkrv](https://github.com/Sumitkrv)). The repository has no license file, so all rights are reserved by default.
