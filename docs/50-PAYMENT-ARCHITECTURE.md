# Payment architecture (Phase 10)

How FOODBOX takes money online with Razorpay, records cash on delivery, refunds, and prints receipts. Setup and daily work are in [payment operations](51-PAYMENT-OPERATIONS.md). Test results are in [Phase 10 verification](52-PHASE-10-VERIFICATION.md).

The Razorpay side follows Razorpay's public documentation. It has been tested against a stand-in only, never against a Razorpay account.

## Parts

| Part | File in `server/src/` | Job |
| --- | --- | --- |
| Gateway adapter | `services/razorpay-provider.js` | The only code that talks to Razorpay. Orders, payments, refunds, both signatures |
| Initiation and verification | `services/payment-checkout.js` | One order and one gateway order per checkout |
| Finalization | `services/payment-finalization.js` | The one place that turns verified money into a confirmed order |
| Webhooks | `services/payment-webhooks.js` | Signature, storage, processing |
| Reconciliation | `services/payment-reconciliation.js`, `payment-jobs.js` | Durable checks of anything unsettled |
| Refunds | `services/refunds.js` | Reserve the amount, then ask the gateway |
| Cash | `services/cod-collections.js` | Records received cash once |
| Reads and documents | `services/payment-reads.js`, `documents.js` | Customer view, admin ledger, totals, PDF |

Browser: `src/lib/razorpay.js` loads Razorpay Checkout only when a payment starts, and `src/lib/use-online-payment.js` runs the flow.

## Records

| Collection | Holds | Changes |
| --- | --- | --- |
| `payments` | One per order: method, amount, captured, refunded, pending and due refunds, status, open problem | Along `paymentTransitions` |
| `paymentattempts` | One per gateway payment ID | Only forward |
| `paymentevents` | History of every payment change | Append-only |
| `refunds` | Each refund with its own reference, status history, and lease | Status only forward |
| `codcollections` | Who recorded which cash, when | Never changed |
| `webhookevents` | Event ID, type, and only the fields needed. No email, phone, or UPI ID. Removed after 180 days | Processing state |
| `paymentjobs` | Checks that are due, with lease and attempts | |
| `invoices` | Number and issue date of each document, fixed at first download | Never changed |

Unique indexes stop a second record for: an order's attempt number, a gateway order ID, a gateway payment ID, a refund ID or reference, a webhook event ID, an order's cash collection, and an order's document of one kind. Optional gateway IDs use partial indexes, so unpaid orders do not collide.

## Payment status

Fulfillment status and payment status are separate. No endpoint sets a payment to paid.

```mermaid
stateDiagram-v2
    [*] --> pending_payment: online
    [*] --> pending_collection: cash on delivery
    pending_payment --> authorized
    pending_payment --> failed
    failed --> captured
    pending_payment --> captured
    authorized --> captured
    authorized --> failed
    pending_payment --> cancelled
    cancelled --> captured: money arrived late
    pending_payment --> reconciliation_required: wrong amount or currency
    captured --> refund_pending
    refund_pending --> partially_refunded
    refund_pending --> refunded
    refund_pending --> captured: refund failed
    partially_refunded --> refund_pending
    pending_collection --> collected: staff record the cash
    pending_collection --> cancelled
    collected --> refund_pending: returned by hand
```

The diagram shows the usual paths. The full list is `paymentTransitions` in `server/src/utils/payment-fields.js`.

## Paying online

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as MongoDB
    participant R as Razorpay
    B->>A: POST /checkout/sessions/:id/payment-attempts (fingerprint, key)
    A->>D: transaction: order pending_payment + payment
    A->>R: create order (our reference as receipt), outside the transaction
    A-->>B: key ID, gateway order ID, amount
    B->>R: hosted Checkout
    R-->>B: payment ID + signature
    B->>A: POST /payments/razorpay/verify
    A->>A: check HMAC with the stored order ID
    A->>R: read the payment
    A->>D: transaction: capture, commit stock, place, coupon, confirm order, trim cart
    R-->>A: webhook (the same finalization, once)
```

Rules:

- The amount comes from the held checkout. The browser sends no amount.
- Starting a payment commits nothing. The holds and the cart stay, and the holds are never extended.
- Calling it again for the same checkout returns the same order and gateway order.
- A valid signature alone confirms nothing. The payment is read from the gateway and its order, amount, currency, and status are compared.
- An authorized payment that is not captured stays pending.
- From the moment a payment starts, cash on delivery and a new checkout are refused until that checkout is cancelled or runs out. Changing the cart does not end it.

## Finalization

The browser's verification, the webhook, reconciliation, and the administrator's check all call `applyPayment`. In one transaction it records the attempt, and on a capture of the exact amount:

1. Records the captured money.
2. Checks that the order still waits, the checkout is held and in time, the reserved batches may still be used, and the delivery place is held.
3. Commits the ingredient reservation, the place, and the coupon use.
4. Confirms the order, marks the checkout consumed, and removes only the bought quantities from the cart.

No ingredient leaves stock here. Issuing stays a separate kitchen action. A repeat of the same news changes nothing.

## Money that cannot be used

| Case | What happens |
| --- | --- |
| Capture after the reservation ran out, or after cancellation | Recorded as captured, flagged `LATE_CAPTURE`, the order stays closed, the amount is due back |
| Reserved batch quarantined or recalled | The same. The checkout ends and everything is released once |
| Second capture for a paid order | Recorded as an extra charge, flagged `EXTRA_CAPTURE`, refundable on its own |
| Amount or currency differs | Nothing is fulfilled. `reconciliation_required`, flagged `AMOUNT_MISMATCH`, no retry offered |
| Paid order is cancelled | The payment stays, flagged `REFUND_DUE` |

No refund is ever sent without a person.

## Calls to the gateway

The gateway is never called inside a database transaction. Before a call, the operation is stored with a unique reference and a 30-second lease.

- **Order creation.** The reference is the Razorpay receipt. After a lost answer the order is searched by that receipt before anything is sent again.
- **Refunds.** The reference is the receipt and the `X-Refund-Idempotency` header. A second try first lists the refunds of the payment.
- A time-out, 5xx, 408, 409, 429, or unreadable answer means **unknown**, never refused.

## Reconciliation

A job is booked for each started payment and each refund that is not finished. The API runs due jobs every `PAYMENT_RECONCILE_INTERVAL_SECONDS`, under a lease, so a restart or a second process loses and doubles nothing. Waits grow from one minute to one day with random spread, for at most 16 tries. Then a payment is flagged `CHECKS_EXHAUSTED`. Giving up never changes what a payment is. A closed, unpaid order is watched for five more days, because money can still arrive.

## Webhooks

`POST /api/v1/payments/razorpay/webhook` has no session and no CSRF token. It is mounted before the JSON parser, limited to 256 KB and rate limited.

1. The HMAC of the raw bytes must match `X-Razorpay-Signature` with the webhook secret.
2. The event is stored by its event ID, then processed, then answered.
3. A duplicate does nothing. A processing failure or a restart leaves it for the job, up to 8 tries.
4. Order of arrival does not matter: an attempt only moves forward.

Handled: `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`. Other events are stored as ignored.

## Refunds

The amount is set aside on the payment in the same transaction that records the refund, so processed, pending, and unknown refunds together never pass the captured amount, also with parallel requests. A refund counts as done only when the gateway reports it processed. A failed one frees its amount. A refund made in the Razorpay dashboard is recorded too.

Cash has no gateway. Its refund records money that staff already returned, and needs a reference.

## Cash on delivery

Offered when `ORDER_COD_ENABLED=true` and the delivery area allows it. The order waits as `pending_collection`. Delivering marks nothing. An administrator records the cash with `POST /api/v1/admin/orders/:number/cod-collection`: the exact total, once, with an `Idempotency-Key`.

## Documents

| Document | When | Never called |
| --- | --- | --- |
| Order summary | Cash on delivery, not collected, not cancelled | A receipt |
| Payment receipt | Money was received, with processed refunds listed | A tax invoice |

There is no tax invoice: the business has given no GSTIN, registered address, or invoice numbering. PDFs are made on request from the order's stored snapshots, are not stored as files, and have no public address.

## Security

- Secrets stay on the server. The browser gets only the public key ID. Logs redact secrets and signatures.
- Card numbers, CVV, OTPs, and UPI PINs are typed only into Razorpay's window.
- Customers read only their own orders, and see the last six characters of a gateway reference.
- The admin ledger is read-only apart from "check with the gateway" and "refund".
- `vercel.json` allows Razorpay's script and frame in the Content Security Policy. These domains are not confirmed against a live Checkout, so test a real payment window before release.
