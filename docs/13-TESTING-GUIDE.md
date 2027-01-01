# 13. Testing guide

Run commands from the repository root in PowerShell.

| Command | Checks | Needs MongoDB |
| --- | --- | --- |
| `npm run lint` | Code style. 2 known warnings | No |
| `npm test` | Prices, filters, product selection, guest cart, coupon, admin, and stock forms, addresses, API client | No |
| `npm run test:server` | API, models, and database behaviour | For database tests |
| `npm run test:e2e` | The built website in Chrome, with the real API | Yes |
| `npm run build` | Production build | No |

## Database tests

They need a **replica set that holds no real data**. The local server from the [README](../README.md#2-start-a-database) works.

```powershell
$env:FOODBOX_TEST_MONGODB_URI = "mongodb://127.0.0.1:27018/?replicaSet=rs0"
npm run test:server
npm run test:e2e
```

- API tests create a database with a random name and delete it afterwards.
- Browser tests delete and rebuild `foodbox_e2e` each time they start.
- `MONGODB_URI` from `server/.env` is never used by tests.
- Without the variable, API database tests are reported as skipped, and browser tests stop with a message.

One test checks that stock changes are refused without transactions. It needs a second, empty server that is **not** a replica set, and is skipped otherwise:

```powershell
New-Item -ItemType Directory -Force "$env:TEMP\foodbox-single"
& "C:\Program Files\MongoDB\Server\8.3\bin\mongod.exe" --port 27019 --bind_ip 127.0.0.1 --dbpath "$env:TEMP\foodbox-single"
```

```powershell
$env:FOODBOX_TEST_STANDALONE_MONGODB_URI = "mongodb://127.0.0.1:27019/"
```

To run one file:

```powershell
cd server
node --test test/lifecycle.integration.test.js
```

## What each file covers

| File | Coverage |
| --- | --- |
| `server/test/foundation.test.js` | Health, methods, formats, API reference, log redaction, validation, new models, seed rules |
| `server/test/lifecycle.integration.test.js` | Failed startup, lost and restored connection, unique fields, clean shutdown |
| `server/test/contract.integration.test.js` | Real replies against the documented schemas |
| `server/test/api.test.js`, `env.test.js`, `models.test.js` | Errors, CORS, rate limits, settings, order rules |
| `server/test/auth*.test.js`, `passwords.test.js`, `frontend-auth.test.js` | Accounts, sessions, email, passwords, session renewal |
| `server/test/authorization.integration.test.js` | Roles, ownership, staff accounts, account update |
| `server/test/google.integration.test.js` | Google sign-in and linking, with a local stand-in for Google |
| `server/test/catalogue-rules.test.js` | Search words, units, portions, pictures, and prices, without a database |
| `server/test/catalogue-admin.integration.test.js` | Editing, publishing, dependencies, stale edits, audit events |
| `server/test/catalogue-search.integration.test.js` | Search, filters, counts, sorting, paging, quotes, related meals |
| `server/test/catalogue-migration.integration.test.js` | Conversion of older catalogues |
| `server/test/inventory-rules.test.js` | Quantities, recipe scaling, FEFO, expiry, states, and costs, without a database |
| `server/test/inventory.integration.test.js` | Batches, ledger, reservations, simultaneous requests, rollback, expiry job, quarantine, consistency check, access, migration |
| `server/test/inventory-topology.integration.test.js` | Refusal on a server without transactions |
| `server/test/media.test.js` | Uploads and removal, with a stand-in for Cloudinary |
| `server/test/coupon-rules.test.js` | Discounts, rounding, shares per line, and reasons, without a database |
| `server/test/cart.integration.test.js` | Ownership, prices, line states, versions, merging, repeats, shared ingredients, wishlist |
| `server/test/coupons.integration.test.js` | Coupon administration, limits, simultaneous use, release, older orders |
| `server/test/delivery-rules.test.js` | Dates, closing times, window states, fees, and tax, without a database |
| `server/test/delivery.integration.test.js` | Addresses, areas, slots, generation, PIN and slot endpoints, migration, check, sample data |
| `server/test/checkout.integration.test.js` | Quote, session, holds, invalidation, expiry, cancellation, order step, access |
| `server/test/checkout-races.integration.test.js` | Simultaneous checkouts, rollback, cancellation against expiry |
| `server/test/orders.integration.test.js` | Placement once and rollback, idempotency, expiry against placement, state machine, issuing stock once, cancel against issue, cancellation, blocked batches, permissions, search, reorder |
| `server/test/order-rules.test.js`, `tests/unit/orders.test.js` | Allowed changes, cancellation rules, request bodies, and that the website's words match the API |
| `server/test/commerce…`, `mongo.integration.test.js` | Cart to order, payments, emails, seed |
| `tests/unit/` | Frontend calculations, filters in the address, form rules, and API client |
| `tests/e2e/` | Customer and admin journeys, and every page at three screen widths. `catalogue-shop` covers the menu and product page, `catalogue-admin` the editing, `inventory` the stock, `cart` the cart, wishlist, and coupons, `checkout` addresses, delivery, and checkout, `orders` placing, fulfillment, cancellation, reorder, and access |

## Measure catalogue speed

```powershell
npm --prefix server run measure:catalogue
```

It fills a temporary database with generated products, batches, and movements, times the common searches and stock lists, and deletes the database. It needs `FOODBOX_TEST_MONGODB_URI` too. The numbers describe your computer, not a production server.

## Rules for new tests

- Add new files in `tests/unit/` to the `test` script. Node 20 does not expand file patterns there.
- Give each database test its own database name, and close servers and connections afterwards.
- Never add a default database address to a test.
- Give test products stock with `test-support/stock.js`. Without batches, nothing can be ordered.
- Shared helpers belong in `server/test-support/`. Node would run them as tests inside `test/`.
- Browser tests keep uploaded pictures in memory. Nothing is sent to Cloudinary.
- Browser tests read account emails from `node_modules/.cache/e2e-mail`. Nothing is sent.
- Browser tests of checkout and orders use their own customer and PIN code. Expiry is tested by moving `expiresAt` in the `foodbox_e2e` database, not by waiting.
- When you fix a bug, add a test that fails without the fix, and record both in the [issue register](06-ISSUE-REGISTER.md).
