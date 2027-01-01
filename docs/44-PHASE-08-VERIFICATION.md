# 44. Phase 8 verification

PIN-code serviceability, addresses, delivery scheduling, and checkout. Checked on 30 December 2026 on Windows 11 with Node 20.20.2, a local MongoDB 8.3.7 replica set, and Chrome. All data was test data.

Statuses: **PASS**, **FAIL**, **BLOCKED** (cannot be checked here), **NOT RUN**.

## Automated checks

| Check | Result | Status |
| --- | --- | --- |
| `npm test` (frontend unit tests) | 62 of 62 | PASS |
| API tests, all 29 files | 287 of 287, none skipped | PASS |
| Browser tests, `npm run test:e2e` | 116 of 116 | PASS |
| `npm run lint` | 0 errors, 2 known warnings | PASS |
| `npm run build` | Customer script 743.36 kB (228.22 kB compressed), admin script 150.69 kB. Vite warns about the customer script (ISSUE-28) | PASS |
| `npm audit --omit=dev`, website and API | 0 advisories | PASS |
| `npm audit`, development tools of the website | 13 advisories, 2 critical, as before (ISSUE-19) | FAIL |
| `delivery:check` and `inventory:check` on the data left by the browser tests | 0 differences. 7 overdue holds that were still waiting for the background job when the test server stopped | PASS |

The API tests ran as three groups at the same time, one test file after another inside a group.

## Delivery and checkout tests

| Area | Covered by | Status |
| --- | --- | --- |
| Dates, closing times, window states, fees, tax | `delivery-rules.test.js` | PASS |
| Addresses, areas, slots, generation, public endpoints, access, migration, sample data | `delivery.integration.test.js` | PASS |
| Quote, session, holds, idempotency, invalidation, expiry, cancellation, order step | `checkout.integration.test.js` | PASS |
| Example total ₹537.00 − ₹53.70 + ₹49.00 = ₹532.30 | API and browser tests | PASS |
| Refusal without transactions | `inventory-topology.integration.test.js` | PASS |
| Replies match the documented schemas | 137 of 148 operations (ISSUE-41) | PASS for those |

### Simultaneous requests

| Scenario | Status |
| --- | --- |
| Two customers, the last place in a slot | PASS |
| Two customers, the last use of a coupon | PASS |
| Checkouts that share an ingredient | PASS |
| The slot fails after ingredients were reserved: nothing is saved | PASS |
| One customer sends the same request many times | PASS |
| Cancellation and expiry at the same time | PASS |
| Checkout while the shop changes stock: no deadlock | PASS |

### Browser flows

| # | Flow | Status |
| --- | --- | --- |
| 1 | Guest, sign-in, cart comes along, checkout | PASS |
| 2 | Add an address and check its PIN code | PASS |
| 3 | A PIN code that is not served | PASS |
| 4 | Date, window, quote | PASS |
| 5 | Coupon, then reserve | PASS |
| 6 | Somebody else takes the last meal | PASS |
| 7 | The window fills up, choose another | PASS |
| 8 | Reload and another tab restore the reservation | PASS |
| 9 | Cancel releases everything | PASS |
| 10 | Expiry releases everything | PASS |
| 11 | One customer cannot see another's checkout or address | PASS |
| 12 | An administrator creates an area and windows, a customer sees them | PASS |

Also: a changed fee is confirmed again, a lost answer does not reserve twice, a missing tax setting closes checkout, address management in the dashboard, and every checkout step at 390, 768, and 1366 px without sideways scrolling.

Expiry was tested by moving the end time in the test database, not by waiting 15 minutes.

### Screen widths

| Width | `checkout.spec.js`: flows 1–12 and seven further tests | Status |
| --- | --- | --- |
| 1366 px (part of `npm run test:e2e`) | 19 of 19 | PASS |
| 768 px | 19 of 19 | PASS |
| 390 px with touch | 19 of 19 | PASS |

The 768 and 390 px runs used a temporary configuration with that screen size. `npm run test:e2e` runs the flows at 1366 px, with three tests that walk through every step at all three widths.

Screenshots of the new pages were looked at for all three widths.

## Scripts on a disposable database

| Script | Result | Status |
| --- | --- | --- |
| `db:delivery` | Preview wrote nothing, apply converted one old slot into an inactive area, a second run changed nothing | PASS |
| `db:indexes` | Completed | PASS |
| `seed:delivery` | Preview, 15 windows and a test address, a repeat added nothing | PASS |
| `seed:delivery` with production settings | Refused | PASS |
| `delivery:check`, `inventory:check` | No differences | PASS |

## Problems found and fixed during verification

ISSUE-71 to ISSUE-73 in the [issue register](06-ISSUE-REGISTER.md), and a wrong sentence in the reservation notice when no coupon was used.

## Not checked

| Item | Status |
| --- | --- |
| MongoDB Atlas | BLOCKED, no account |
| Real email delivery, Google sign-in, Cloudinary | BLOCKED, no accounts |
| Real delivery areas, fees, windows, and tax rules | BLOCKED, business input |
| Deployed website | NOT RUN, nothing was deployed |
| Other browsers than Chrome, screen readers, load tests | NOT RUN |
| Database speed with many areas and slots | NOT RUN |

## Before real use

1. Set `CHECKOUT_TAX_MODE`, and the rates if tax is added, after advice from an accountant.
2. Run `db:indexes`, and `db:delivery` for a database with older slots.
3. Create and activate the real delivery areas, then their windows.
4. Run `delivery:check`.

## Readiness for Phase 9

A checkout session keeps valid, temporary holds, and the existing cash-on-delivery order takes them over. Phase 9 can build the order lifecycle on this. It was not started.
