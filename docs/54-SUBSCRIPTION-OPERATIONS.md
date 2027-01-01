# Subscription operations and Razorpay Test Mode setup

## Environment variables

All subscription switches default to **off** in `server/.env.example`:

| Variable | Default | Description |
| --- | --- | --- |
| `SUBSCRIPTIONS_ENABLED` | `false` | Enables meal box subscriptions with `MANUAL_RENEWAL` (works without Razorpay when `ORDER_COD_ENABLED=true` or online payments are configured). Requires `CHECKOUT_TAX_MODE`. |
| `SUBSCRIPTIONS_AUTO_BILLING_ENABLED` | `false` | Enables optional `AUTO_RENEWAL` through Razorpay Subscriptions. Requires `SUBSCRIPTIONS_ENABLED=true`, all three `RAZORPAY_*` keys, `DELIVERY_BOOKING_HORIZON_DAYS >= 5`, and Subscriptions enabled on the merchant account. |
| `SUBSCRIPTION_JOB_INTERVAL_SECONDS` | `60` | How often the durable DB-leased scheduler polls for due subscription work (10–3600). |
| `SUBSCRIPTION_LOOKAHEAD_DAYS` | `28` | How many days ahead upcoming `SubscriptionCycle` rows are generated (7–90). Planning reserves no stock. |

Background jobs still run when `SUBSCRIPTIONS_ENABLED=false` so existing subscriptions and in-flight charges continue to advance and reconcile safely.

## Razorpay Subscriptions Test Mode checklist

Before enabling `SUBSCRIPTIONS_AUTO_BILLING_ENABLED=true`:

1. Use **Test Mode** credentials only (`rzp_test_...`). The API refuses `rzp_live_...` outside production.
2. Confirm **Subscriptions** is enabled on your Razorpay Test Mode account.
3. Configure the webhook URL pointing to `/api/v1/payments/razorpay/webhook` with your `RAZORPAY_WEBHOOK_SECRET`.
4. Subscribe to:
   - `subscription.authenticated`
   - `subscription.activated`
   - `subscription.charged`
   - `subscription.pending`
   - `subscription.halted`
   - `subscription.cancelled`
   - `subscription.paused`
   - `subscription.resumed`
   - `subscription.completed`
   - `subscription.updated`
5. Verify in Test Mode:
   - Mandate authorization uses `HMAC-SHA256(payment_id|subscription_id, key_secret)` and never trusts browser callbacks alone.
   - Initial authorization does not create a paid delivery order.
   - A verified recurring charge maps to the matching cycle and creates exactly one confirmed order.
   - Unfulfillable captured charges are kept as cancelled orders with a `CHARGE_TO_RETURN` notice for authorized human refunding (never auto-refunded).
   - Pausing/cancelling an active auto-renewal subscription stays in `PAUSE_REQUESTED` / `CANCEL_REQUESTED` until Razorpay confirms the state.

## Webhook handling

Subscription webhook events share the Phase 10 raw-body signature verification, durable `WebhookEvent` storage, deduplication, and retry queue in `server/src/services/payment-webhooks.js`. Subscription webhooks do **not** trust the event payload state blindly; they call `reconcileByProvider`, which fetches authoritative subscription and invoice state from Razorpay.

## Scheduler and recovery

- One `SubscriptionJob` record exists per active subscription.
- Multiple workers lease jobs atomically (`leaseId`, `leaseUntil` of 120 seconds).
- Transient network/provider failures retry with exponential backoff up to 24 attempts; other faults stop at 8 attempts and mark the job `exhausted` (visible under **Admin > Subscriptions > Needs attention only**).
- Administrators can trigger **Reconcile** (`POST /api/v1/admin/subscriptions/:id/reconcile`) to reset the job and fetch fresh gateway state without modifying customer agreements or debiting arbitrary amounts.

## Ingredient demand forecasting

`GET /api/v1/admin/subscriptions/forecast?from=YYYY-MM-DD&to=YYYY-MM-DD&zoneId=...` aggregates:
- `committedMilli`: confirmed orders whose stock is reserved and not yet issued.
- `reservedMilli`: open `CheckoutSession` holds.
- `plannedMilli`: unheld upcoming subscription cycles (using explicit meal selections, or default meals when `useDefaults` is true and the deadline was not missed).
- `incompleteSelection`: cycles without meals or defaults (reported explicitly, never guessed).

Skipped and cancelled cycles are excluded. Confirmed subscription orders are counted once under `committedMilli` (never double counted).

## Current limitations

- Auto-renewal has been tested against `server/test-support/fake-razorpay.js` and unit tests only; it has **not** been verified against a live Razorpay Test Mode account.
- MongoDB integration tests for Phase 11 require `FOODBOX_TEST_MONGODB_URI` pointing to a disposable MongoDB replica set.
- Automatic plan upgrades/downgrades and per-cycle skips are disabled for `AUTO_RENEWAL` subscriptions so recurring charges cannot silently change.
- Estimated monthly value in Admin Subscription figures is a projection from active agreements (`estimatedMonthlyMinor`), not guaranteed or collected revenue.
