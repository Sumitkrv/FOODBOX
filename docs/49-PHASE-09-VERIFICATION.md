# 49. Phase 9 verification

Order placement, fulfillment, cancellation, reorder, and order management. Checked on 30 December 2026 on Windows 11 with Node 20.20.2, a local MongoDB 8.3.7 replica set, and Chrome. All data was test data.

Statuses: **PASS**, **FAIL**, **BLOCKED** (cannot be checked here), **NOT RUN**.

## Automated checks

| Check | Result | Status |
| --- | --- | --- |
| `npm test` (frontend unit tests) | 64 of 64 | PASS |
| API tests, all 31 files | 314 of 314, none skipped | PASS |
| Browser tests, `npm run test:e2e` | 124 of 124 | PASS |
| `npm run lint` | 0 errors, 2 known warnings | PASS |
| `npm run build` | Customer script 750.42 kB (230.15 kB compressed), admin script 155.50 kB. Vite warns about the customer script (ISSUE-28) | PASS |
| `npm audit --omit=dev`, website and API | 0 advisories | PASS |
| `npm audit`, development tools of the website | 13 advisories, 2 critical, as before (ISSUE-19) | FAIL |
| `inventory:check` and `delivery:check` on the data left by the browser tests | 0 differences | PASS |
| Replies match the documented schemas | 142 of 152 operations (ISSUE-41) | PASS for those |

The API tests ran as three groups at the same time. One test needed a second database without transactions. In that run it failed, because it did not switch cash on delivery on. Its settings were corrected and it passed when run again on its own.

## Order tests

`server/test/orders.integration.test.js`, `order-rules.test.js`, and `tests/unit/orders.test.js`.

| Area | Status |
| --- | --- |
| Valid, expired, cancelled, and consumed checkout; switched-off payment method; a changed fingerprint | PASS |
| The same key, and the same key with other content | PASS |
| Snapshots stay after price, name, and address changes | PASS |
| Every allowed and several refused status changes, stale versions, missing reasons | PASS |
| History cannot be updated or deleted | PASS |
| Cancellation by customer and admin, once, with every resource; cutoff rules | PASS |
| Delivery failed, sent again, delivered; cash recorded separately | PASS |
| Blocked batch, other stock, resume, cancel | PASS |
| Other customers, guests, customers on admin routes, missing CSRF token, extra fields | PASS |
| Admin search, filters, pages, and refused query parameters | PASS |
| Reorder with a changed price, repeated requests, no order created | PASS |

### Simultaneous requests

| Scenario | Result | Status |
| --- | --- | --- |
| 1. Identical placement requests | One order | PASS |
| 2. The checkout expires while the order is placed | An order with everything committed, or everything released | PASS |
| 3. A write fails after stock, place, and coupon were committed | Everything rolled back, the checkout still usable | PASS |
| 4. Two administrators issue ingredients | Stock used once | PASS |
| 5. Cancellation against issue | One succeeds, balances agree | PASS |
| 6. A committed batch is quarantined, then issue is tried | Refused, and the order is stopped with the reason | PASS |

Balances, movements, and reservations were compared by the stock and delivery checks after these tests.

### Browser flows

| # | Flow | Status |
| --- | --- | --- |
| 1 | Sign in, customized meal, address, slot, cash on delivery, confirmation | PASS |
| 2 | Confirmation, dashboard, history, details | PASS |
| 3 | Admin finds the order, prepares, issues, packs | PASS |
| 4 | Admin dispatches and delivers, the customer's timeline follows | PASS |
| 5 | Customer cancels, place and ingredients are released | PASS |
| 6 | Reorder is reviewed in the cart | PASS |
| 7 | An unknown reference shows nothing | PASS |
| 8 | Customer B cannot open customer A's order | PASS |
| 9 | A new price leaves the earlier order's amounts | PASS |
| 10 | Place order again after a lost reply gives one order | PASS |

### Screen widths

| Width | `orders.spec.js` | Status |
| --- | --- | --- |
| 1366 px (part of `npm run test:e2e`) | All, with one test that walks customer and admin order pages at all three widths | PASS |
| 768 px | 8 of 8 | PASS |
| 390 px with touch | 8 of 8 | PASS |

The 768 and 390 px runs used a temporary configuration with that screen size. Screenshots of the admin order page and the tracking page were looked at.

## Scripts

| Script | Result | Status |
| --- | --- | --- |
| `db:indexes` on the development database | Completed | PASS |

## Problems found and fixed

ISSUE-75 to ISSUE-77 and ISSUE-81 in the [issue register](06-ISSUE-REGISTER.md). During verification, the admin search treated a name made only of the letters A to F as an order reference. It now needs a digit or the `FBX-` prefix.

## Not checked

| Item | Status |
| --- | --- |
| MongoDB Atlas | BLOCKED, no account |
| Real email delivery, Google sign-in, Cloudinary | BLOCKED, no accounts |
| Real orders, delivery areas, fees, tax rules, and a cancellation policy | BLOCKED, business input |
| Deployed website | NOT RUN, nothing was deployed |
| Other browsers than Chrome, screen readers, load tests | NOT RUN |
| Database speed with many orders | NOT RUN |
| Online payment and refunds | NOT RUN, not built |

## Before real use

1. Run `db:indexes`.
2. Set `ORDER_COD_ENABLED=true`, and confirm the cancellation rule and `ORDER_CANCEL_CUTOFF_MINUTES`.
3. Receive real stock and set up real delivery areas and windows.
4. Set up email delivery so that customers hear about their orders.
5. Run `inventory:check` and `delivery:check`.

## Readiness for Phase 10

The `pending_payment` status, a payment record separate from fulfillment, timed stock holds, and one-time placement are in place for online payment. Payment itself, verification, webhooks, and refunds are not built. Phase 10 was not started.
