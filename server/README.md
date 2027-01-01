# FOODBOX API

This package provides FOODBOX's Express API, MongoDB models, public catalog, authentication, persistent carts, wishlists, addresses, and cash-on-delivery checkout. Start with the [root README](../README.md) to set up the project. The [backend architecture](../docs/09-BACKEND-ARCHITECTURE.md) explains the structure, and the [implementation plan](../IMPLEMENTATION_PLAN.md) describes the broader fulfillment and subscription workflows.

## Local setup

Use Node.js 24 LTS and npm. From the repository root in PowerShell:

```powershell
cd server
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run seed -- --dry-run
npm run dev
```

The default address is `http://127.0.0.1:4000`. With empty database settings, liveness returns `200` and readiness and valid catalog reads return `503`. A supplied MongoDB configuration must connect at startup. Configuration is read from `server/.env` and process environment variables, with the process environment taking precedence.

## Connect MongoDB Atlas

1. Create or select an Atlas cluster and database for development. Create an Atlas **database user** with access to that database and allow the API host's IP or private network to connect.
2. Copy the Atlas driver connection URI into `MONGODB_URI` in `server/.env`. Fill in the database username and password and percent-encode any reserved characters in the password. Set `MONGODB_DB_NAME` to the exact application database name. Store production values in the hosting provider's secret manager. [Atlas connection guide](https://www.mongodb.com/docs/atlas/connect-your-application/)
3. Run `npm run db:indexes` with credentials authorized to create indexes on the selected database. This creates declared indexes without dropping unrelated indexes. Deploy index changes deliberately and resolve existing duplicates before applying a new unique index.
4. Run `npm run seed -- --publish-demo` against a fresh **development** database, then start or restart the API. Check `/api/v1/health/ready` for a successful database ping and open `/api/v1/products?category=family` to verify the seeded public catalog.

The seed imports the eight categories, 41 ingredients, nine kits and three add-on definitions from `src/lib/data.js`. It preserves public slugs, offers one to four servings of single-serving kits at the storefront's original linear price, keeps the family box at four servings, converts rupees to paise, normalizes piece units, and carries over nutrition values as per serving for single-serving kits and with an unspecified basis otherwise. It validates every candidate before any data writes. Ratings, reviews, coupons, and user records are excluded.

`npm run seed` inserts missing records as drafts. `--publish-demo` publishes newly inserted demo fixtures in development or test. Existing records, publish status and timestamps are preserved on subsequent runs, even when flags change. Seeding is refused in production and for database names that contain `prod` or `live`. Enter production records under **Admin → Products** after verifying pricing, recipes, media, nutrition and allergen information.

## API

Routes use the `/api/v1` prefix. Products are read in numbered pages with `page` and `limit`. Plans and reviews use a cursor: pass the returned `meta.nextCursor` to the next request. A null cursor marks the last page.

| Endpoint | Response and filters |
| --- | --- |
| `GET /health` | Summary of the API state for people |
| `GET /health/live` | Process liveness |
| `GET /health/ready` | Database readiness verified with a ping |
| `GET /categories` | Active categories in the chosen order |
| `GET /products` | Published products with filters, sorting, and counts. See [filtering](../docs/26-FILTERING-AND-PAGINATION.md) |
| `GET /products/suggestions`, `GET /products/collections` | Suggestions while typing, and ready-made filters |
| `GET /products/:slug` | Published product with enabled serving sizes and add-ons, recipe, nutrition, allergen review status, and `revision` |
| `GET /products/:slug/reviews` | Published reviews from delivered purchases. Supports `cursor`. |
| `GET /products/:slug/related` | Similar products with the reason for each |
| `POST /products/:slug/quote` | Price, ingredient amounts, and nutrition of one selection. Changes nothing. |
| `POST /products/:slug/availability` | Whether a selection can be made from the ingredient stock right now. Gives no quantities and reserves nothing. |
| `GET /plans` | Published subscription plan versions. Supports `limit` and `cursor`. |

Outside production, `/api/docs` serves an interactive reference of every route and `/api/openapi.json` its OpenAPI document. See the [API documentation guide](../docs/12-API-DOCUMENTATION.md).

Success responses contain `success`, `data`, and `requestId`, plus `meta` for paged responses and `message` for health checks. Error responses contain `success: false`, `error.code`, `error.message`, and `requestId`. Validation failures also include field-level details. The request ID appears in the `X-Request-ID` header and in server logs.

Prices such as `priceMinor: 59900` represent ₹599. Order documents retain a copy of kit names, portions, recipe versions, add-on prices, all line amounts, delivery details, and the full price breakdown at purchase. Future write services should populate these snapshots using authoritative pricing and validate monetary and ownership rules before accepting an order.

## Catalogue management

| Topic | Document |
| --- | --- |
| Structure, publishing, dependencies | [20](../docs/20-CATALOGUE-ARCHITECTURE.md) |
| Fields of every record | [21](../docs/21-PRODUCT-AND-RECIPE-MODELS.md) |
| Pictures and Cloudinary | [22](../docs/22-MEDIA-UPLOAD-SETUP.md) |
| Conversion of a catalogue from before Phase 4 | [23](../docs/23-CATALOGUE-MIGRATION-GUIDE.md) |
| Search and indexes | [25](../docs/25-CATALOGUE-SEARCH-ARCHITECTURE.md) |
| Quotes and customization | [27](../docs/27-PRODUCT-CUSTOMIZATION-AND-PRICING.md) |

After an update, run `npm run db:indexes`, then `npm run db:catalog` to see whether the catalogue needs a conversion. For a database from before Phase 6, run `npm run db:inventory` as well: see [updating stock](../docs/10-DATABASE-SETUP.md#update-stock-from-an-earlier-version). Seeded kits have no diet type, and an allergen list nobody has reviewed. Verify recipes, nutrition, allergens, and diets before publishing real products.

## Inventory

Stock is counted by ingredient, in batches with an expiry date. The recipe decides what a kit needs. An order reserves its ingredients when it is placed, uses them when they are issued, and releases them when it is cancelled before that.

| Topic | Document |
| --- | --- |
| Records, quantities, and availability | [30](../docs/30-INVENTORY-ARCHITECTURE.md) |
| Batches, expiry order, and the ledger | [31](../docs/31-STOCK-BATCH-AND-FEFO-DESIGN.md) |
| Reservations, transactions, and the background job | [32](../docs/32-RESERVATION-AND-CONCURRENCY.md) |
| Suppliers and daily work | [33](../docs/33-SUPPLIER-AND-STOCK-OPERATIONS.md) |

Admin routes are under `/admin/inventory` and `/admin/suppliers`. The [API contract](../docs/05-API-CONTRACT.md#inventory) lists them. Every stock change needs an `Idempotency-Key` header.

## Delivery and checkout

Run `npm run db:indexes` after updating the API. Checkout needs a MongoDB replica set, `CHECKOUT_TAX_MODE` in `.env`, published meal kits with received ingredients, and an **active** delivery area with windows, set up under **Admin → Delivery Areas** and **Delivery Slots**. For local work, `npm run seed:delivery` adds a made-up area. There is no default tax setting: without it, checkout answers `CHECKOUT_NOT_CONFIGURED`.

| Topic | Document |
| --- | --- |
| Areas, PIN check, fees, tax | [40](../docs/40-DELIVERY-SERVICEABILITY.md) |
| Addresses and delivery windows | [41](../docs/41-ADDRESS-AND-DELIVERY-SLOTS.md) |
| Quote, session, order step | [42](../docs/42-CHECKOUT-ARCHITECTURE.md) |
| Transactions, holds, expiry | [43](../docs/43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md) |

Prices are integer paise. A checkout is paid in cash on delivery or online through Razorpay, whichever is switched on. A cash order is confirmed at once, with payment pending collection. An online order is confirmed only after a verified capture.

## Payments

See [architecture](../docs/50-PAYMENT-ARCHITECTURE.md) and [setup with Test Mode](../docs/51-PAYMENT-OPERATIONS.md). Online payment is off by default. Run `npm run db:indexes` before turning it on. It has been tested against a stand-in for Razorpay only.

| Endpoint under `/api/v1` | Behavior |
| --- | --- |
| `POST /checkout/sessions/:id/payment-attempts` | Start, or find again, the payment of a held checkout. Needs an `Idempotency-Key`. |
| `POST /payments/razorpay/verify` | Check the signature and the payment, then confirm. |
| `POST /payments/razorpay/webhook` | Signed messages from Razorpay. |
| `GET /orders/:number/payment`, `…/invoice` | Own payment status and PDF. |
| `/admin/payments`, `/summary`, `/:id`, `/:id/reconcile`, `/:id/refunds` | Ledger, checks, and refunds. |

## Cart and wishlist

A guest's cart stays in the browser, and `POST /cart/preview` checks and prices it without saving anything. After sign-in, the browser sends it once to `POST /cart/merge`. See [cart architecture](../docs/35-CART-ARCHITECTURE.md), [pricing](../docs/36-PRICING-AND-DISCOUNT-ENGINE.md), [wishlist and coupons](../docs/37-WISHLIST-AND-COUPON-MANAGEMENT.md), and [merging](../docs/38-CART-MERGING-AND-CONCURRENCY.md). Address removal archives the address and retains order snapshots. An address used by an active or pending subscription can be removed after the subscription has a different address.

| Endpoint | Behavior |
| --- | --- |
| `POST /cart/preview` | Check and price a cart that is not saved. Public. |
| `GET /cart`, `POST /cart/items`, `PATCH/DELETE /cart/items/:id`, `POST /cart/items/:id/save`, `DELETE /cart` | Read or edit the signed-in customer's cart. Adding needs an `Idempotency-Key` header. The other changes use the returned cart `version`. |
| `POST /cart/merge` | Bring guest selections in, once per `Idempotency-Key`. |
| `POST/DELETE /cart/coupon` | Apply or remove a code using the cart version. The API enforces eligibility and rechecks it on confirmation. |
| `GET /wishlist`, `GET /wishlist/ids`, `PUT/DELETE /wishlist/items/:productId`, `POST /wishlist/items/:productId/move` | Read, save, remove, or move a signed-in customer's saved meal kit. Moving removes the wishlist entry only when the cart write succeeds. |
| `GET/POST /users/me/addresses`, `GET/PATCH/DELETE /users/me/addresses/:id`, `PUT …/:id/default` | Read and manage the signed-in user's delivery addresses and default. |
| `GET /delivery/serviceability`, `GET /delivery/slots` | Public PIN check and bookable windows. Read only. |
| `POST /checkout/quote` | Total for an owned address, a window, and the cart `version`. Writes nothing. |
| `POST /checkout/sessions`, `GET /checkout/sessions/current`, `GET …/:id`, `POST …/:id/cancel` | Hold stock, a delivery place, and a coupon use for a limited time. Preparing needs an `Idempotency-Key`. |
| `POST /orders` | Place a cash-on-delivery order from a session with `checkoutSessionId`, `paymentMethod: "cod"`, `fingerprint`, and an `Idempotency-Key`. A repeat returns the same order. |
| `/admin/delivery-zones`, `/admin/delivery-slots`, `POST /admin/delivery-slots/generate` | Manage delivery areas and windows. |
| `GET/POST /admin/coupons`, `GET/PATCH/DELETE /admin/coupons/:id`, `POST /admin/coupons/preview` | Find, create, change, try, and archive coupons. |

Cart changes send identifiers and quantities. Preparing a checkout reserves stock, a delivery place, and a coupon use in one transaction, and the order step takes them over in another. If somebody else takes the last stock or place, the unsuccessful checkout keeps its cart. [Mongoose transactions](https://mongoosejs.com/docs/transactions.html)

## Order management and tracking

Run `npm run db:indexes` before enabling the order routes. Set `ORDER_COD_ENABLED=true` to offer cash on delivery; without it no order can be placed. See [order management](../docs/45-ORDER-MANAGEMENT-ARCHITECTURE.md), the [state machine](../docs/46-ORDER-STATE-MACHINE.md), [transactions](../docs/47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md), and [cancellation and reorder](../docs/48-CANCELLATION-AND-REORDER.md).

Orders start at `confirmed` with payment `pending_collection`. Administrators start preparation, issue the ingredients, confirm packing, record dispatch and delivery, and record the cash. An order whose batch is blocked becomes `fulfillment_exception` until it is resolved or cancelled. Customers cancel before the kitchen starts. An online order waits as `pending_payment` until its money is verified. Orders from before Phase 9 remain readable by their reference.

Order emails use the SMTP settings below and link to `APP_ORIGIN`. Each change commits its email job with the order. The server checks the queue and expired payment deadlines every 15 seconds, and retries SMTP failures with backoff. The email relay can redeliver a message if a process stops after relay acceptance and before recording the send. For local development, use a capture relay to see confirmations and updates. The email queue stays pending when SMTP is unconfigured.

| Endpoint under `/api/v1` | Behavior |
| --- | --- |
| `GET /orders`, `GET /orders/:number` | Own history (`view`, `page`, `limit`) and details. |
| `GET /orders/:number/timeline`, `…/receipt` | Owner-only timeline and text download. `tracking` is the older name of `timeline`. |
| `POST /orders/:number/cancel` | Cancel as the owner using the order `version` and an optional `reason`. |
| `POST /orders/:number/reorder` | Add available items to the owner's cart. Needs an `Idempotency-Key`. |
| `GET /admin/orders`, `GET /admin/orders/:number` | Search, filters, sorting, and full detail. |
| `POST /admin/orders/:number/transition`, `/issue-inventory`, `/cancel`, `/resolve-exception` | One change each, with `version` and an `Idempotency-Key`. |
| `POST /admin/orders/:number/cod-collection` | Record cash collected on delivery, with `amountMinor` and an `Idempotency-Key`. |

## Accounts and sessions

| Topic | Document |
| --- | --- |
| Sessions, tokens, verification, Google | [15](../docs/15-AUTHENTICATION-ARCHITECTURE.md) |
| Roles, ownership, staff accounts | [16](../docs/16-AUTHORIZATION-AND-RBAC.md) |
| Passwords, limits, security events | [17](../docs/17-ACCOUNT-SECURITY.md) |
| Google and email setup | [18](../docs/18-OAUTH-AND-EMAIL-SETUP.md) |

Accounts need a MongoDB replica set, `AUTH_SECRET`, and `APP_ORIGIN`. Run `npm run db:indexes` before exposing the routes. Serve the website and API behind one HTTPS origin: route `/api/v1/:path*` to the Express host **before** the Vercel SPA fallback, and preserve `Origin`, `Cookie`, and `Set-Cookie` on the proxy. [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Tests and scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start with Node watch mode |
| `npm start` | Start with the configured environment |
| `npm run start:production` | Start with production validation and headers enforced |
| `npm test` | Run configuration, schema, API, and optional MongoDB integration tests |
| `npm run test:integration` | Run only the database tests |
| `npm run db:init-local` | Turn a local `mongod --replSet` server into a replica set |
| `npm run db:indexes` | Ensure all declared model indexes |
| `npm run db:catalog` | Preview the conversion of a catalogue from before Phase 4. Add `-- --apply` to convert it |
| `npm run db:inventory` | Preview the removal of finished-kit counts from before Phase 6. Add `-- --apply` to do it |
| `npm run inventory:check` | Compare stock balances, movements, and reservations. Changes nothing |
| `npm run delivery:check` | Compare delivery slot numbers and open checkouts with their records. Changes nothing |
| `npm run db:delivery` | Preview the conversion of delivery slots from before Phase 8. Add `-- --apply` to convert them |
| `npm run seed:delivery` | Add a made-up delivery area for development. Add `-- --dry-run` to preview. Refused in production |
| `npm run seed:inventory` | Add labelled sample stock for development. Refused in production |
| `npm run media:clean` | List uploaded pictures that nothing has used for a day. Add `-- --apply` to delete them |
| `npm run measure:catalogue` | Time the catalogue and inventory with generated records in a temporary database |
| `npm run seed -- --dry-run` | Validate the seed records without writing |
| `npm run admin:bootstrap`, `npm run agent:create` | Create a staff account. Asks for the details in the terminal |
| `npm run db:accounts` | Show accounts that need the current status names. Add `-- --apply` to update them |

For integration checks, set `FOODBOX_TEST_MONGODB_URI` in the test process environment to a disposable MongoDB replica set. Set `FOODBOX_TEST_STANDALONE_MONGODB_URI` as well to test the refusal on a server without transactions. Each suite creates a randomly named test database and drops it at the end. The suites are reported as skipped if the variable is unset. Authentication integration tests capture verification and reset email in memory. The frontend refresh tests, HTTP tests, and schema tests run without MongoDB credentials.

## Production configuration

- Run the index command as a release step and use `npm run start:production` with a dedicated Atlas database. Automatic index creation is disabled in the API process.
- Bind `HOST` and set `PORT` for the hosting environment. Set `TRUST_PROXY_HOPS` to match the actual, fixed proxy path before enabling forwarded client addresses. Set `CORS_ORIGINS` to exact HTTPS storefront origins for cross-origin browser requests. Use an empty list for a same-origin setup that sends no Origin header on reads. [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies.html)
- Point liveness probes at `/api/v1/health/live` and readiness probes at `/api/v1/health/ready`. The latter can become unavailable during a database outage.
- The rate limiter uses an in-process store. Use an edge or shared limiter when running multiple replicas. The API logs request IDs, matched route patterns, methods, status, and latency, keeping request bodies, headers, query strings, and connection credentials out of request logs.
