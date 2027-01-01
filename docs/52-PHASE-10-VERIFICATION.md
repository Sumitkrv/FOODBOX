# 52. Phase 10 verification

Online payment with Razorpay, cash on delivery collection, refunds, reconciliation, payment documents, and payment management. Checked on 30 December 2026 on Windows 11 with Node 20.20.2, a local MongoDB 8.3.7 replica set, and Chrome. All data was test data.

**FOODBOX has never been connected to Razorpay.** No account or keys were available. Every online payment result below was produced against a stand-in gateway (`server/test-support/fake-razorpay.js`) and, in the browser, a stand-in for the Checkout window. They show how FOODBOX behaves when Razorpay answers as its documentation says. They do not show that Razorpay does.

Statuses: **PASS**, **FAIL**, **BLOCKED** (cannot be checked here), **NOT RUN**.

## Automated checks

| Check | Result | Status |
| --- | --- | --- |
| `npm test` (frontend unit tests) | 66 of 66 | PASS |
| API tests, `node --test`, with the standalone server test | 349 of 349, none skipped | PASS |
| Document tests in `payments.integration.test.js`, run again after one case was added | All pass | PASS |
| Browser tests, `npm run test:e2e` | 129 of 130. One test still expected the earlier words for collected cash | FAIL |
| `orders.spec.js`, run again after that expectation was corrected | 8 of 8 | PASS |
| `npm run lint` | 0 errors, 2 known warnings | PASS |
| `npm run build` | Customer script 764.17 kB (234.99 kB compressed), admin script 170.58 kB. Vite warns about the customer script (ISSUE-28) | PASS |
| `npm audit --omit=dev`, website and API | 0 advisories | PASS |
| `inventory:check` and `delivery:check`, development database and the data left by the order browser tests | 0 differences | PASS |
| Replies match the documented schemas | 142 of 164 operations in the contract test. Most payment replies are checked in the payment tests instead (ISSUE-41) | PASS for those |

The whole browser suite was not run a second time after the correction. Only the test file changed.

## Payment tests

`server/test/payments.integration.test.js`, `payments.test.js`, and `tests/unit/payments.test.js`. All against the stand-in gateway.

| Area | Status |
| --- | --- |
| Online payment is off until it is configured, and nothing new starts when it is switched off | PASS |
| The amount and the checkout come from the server; another customer's checkout is refused | PASS |
| An outage or a lost answer creates one order at the gateway | PASS |
| A forged or foreign confirmation is refused | PASS |
| An authorised payment stays pending until it is captured; a wrong amount or currency never fulfils | PASS |
| A failed try can be repeated on the same order | PASS |
| Webhooks with a wrong signature change nothing; a stored event that was not processed is processed later | PASS |
| A callback and a webhook at the same moment confirm the order once | PASS |
| A payment that nobody reported is found by reconciliation | PASS |
| A late payment, and a second charge of a paid order, are recorded and flagged, not fulfilled | PASS |
| A failure part-way rolls everything back; cancelling while the money arrives loses neither | PASS |
| A recalled batch ends a paying checkout | PASS |
| Refunds: administrators only, never more than was captured, once for one key, failed amounts freed, unknown results looked up | PASS |
| Cash is recorded once, for the exact amount, by an administrator | PASS |
| Documents: owner and administrator only, no document before money or an order, unchanged after a price or name change | PASS |
| Signature checks, refusal against unknown result, automatic capture, payment states move forward only | PASS |

### Browser flows

`tests/e2e/payments.spec.js`, part of the full run above.

| # | Flow | Status |
| --- | --- | --- |
| 1 | An online payment is verified, confirms the order, and gives a receipt | PASS |
| 2 | A closed window and a declined try leave the order open, and it can be paid later | PASS |
| 3 | An approved payment stays pending until it is captured | PASS |
| 4 | Cash on delivery is still a choice beside online payment | PASS |
| 5 | An administrator refunds part of a payment, and both sides see it | PASS |
| 6 | Without the payment script nothing is charged, and the customer is told | PASS |

The payment flows check for sideways scrolling at 390, 768, and 1366 px. Screenshots of the customer and admin payment pages, and sample PDF documents, were looked at.

## Scripts

| Script | Result | Status |
| --- | --- | --- |
| `db:indexes` on the development database | New indexes added, no records changed | PASS |

## Problems found and fixed

- No refund could be saved: a fixed default on the refund currency made Mongoose refuse the record. Found by the refund tests.
- ISSUE-82: cash could be recorded as collected by an empty request.
- ISSUE-83: the text download was called a receipt before any money arrived.
- PDF documents: two lines overlapped, one showed an internal status word, and copied text lost letters.

See the [issue register](06-ISSUE-REGISTER.md). ISSUE-84 to ISSUE-89 remain open.

## Not checked

| Item | Status |
| --- | --- |
| Razorpay Test Mode: order, Checkout window, signature, capture, webhook, refund | BLOCKED, no account or keys (ISSUE-85) |
| The content security policy in `vercel.json` against the real Checkout window | BLOCKED, same reason |
| Live payments and real money | NOT RUN, not allowed during development |
| Session expiry during a payment, and payment with the keyboard only, in a browser | NOT RUN |
| MongoDB Atlas, real email, Google sign-in, Cloudinary | BLOCKED, no accounts |
| Tax invoices and credit notes | NOT RUN, not built (ISSUE-86) |
| Deployed website | NOT RUN, nothing was deployed |
| Other browsers than Chrome, screen readers, load tests | NOT RUN |

## Before real use

1. Run `db:indexes`.
2. Follow [payment operations](51-PAYMENT-OPERATIONS.md): create Test Mode keys and a webhook, set the four payment settings, and work through its checklist with Razorpay.
3. Publish a refund and cancellation policy. The footer's "Refund Policy" link leads to the terms, which have none (ISSUE-89).
4. Give the business's tax details before any tax invoice is offered.
5. Keep `PAYMENTS_ONLINE_ENABLED=false` until step 2 passes.

## Readiness for Phase 11

The payment code is complete for test use and tested against the stand-in gateway. It is not ready to take money until ISSUE-85 is closed. Phase 11 was not started.
