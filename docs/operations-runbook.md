# FOODBOX — Operations, Monitoring, Backup & Incident Runbook (Phase 18)

## 1. Health Checks & Graceful Shutdown

| Endpoint | Purpose | Behavior |
| --- | --- | --- |
| `GET /api/v1/health/live` | Liveness probe (Docker `HEALTHCHECK`, restarts) | `200` when the Node event loop responds (`{ status: "alive" }`) |
| `GET /api/v1/health/ready` | Readiness probe (Render, load balancer, deploy smoke checks) | `200` when not shutting down and MongoDB `ping` succeeds; `503` otherwise |
| `GET /api/v1/health` | Human summary | `200` with `{ status: "ok" \| "degraded", database: "connected" \| "unavailable" }` |

None of these endpoints expose connection strings, secrets, versions, or stack traces.

On `SIGINT`/`SIGTERM`, `server/src/lifecycle.js`:
1. Marks `stopping` so `/health/ready` immediately returns `503`.
2. Stops accepting new HTTP connections (`server.close`).
3. Clears interval timers and awaits any in-flight `order-jobs`, `inventory-jobs`, `subscription-jobs`, and `payment-jobs` round.
4. Enforces a bounded `10s` deadline before closing remaining sockets.
5. Disconnects Mongoose, removes listeners, and flushes Pino logs.

## 2. Background Jobs Inventory

| Job Module | Interval / Lease | Responsibility | Duplicate / Crash Safety |
| --- | --- | --- | --- |
| `order-jobs.js` | Every `15s` / `1m` claim lease | Expire lapsed `pending_payment` orders, send queued `OrderEmail` rows | Atomic `findOneAndUpdate` claim with UUID; exponential retry backoff (up to 60m) |
| `inventory-jobs.js` | `INVENTORY_SWEEP_INTERVAL_SECONDS` (default `60s`) | Sweep expired/invalidated checkouts, release overdue holds, flag orders on blocked batches, refresh stock alerts | Reads due work directly from MongoDB; safe across restarts and multiple replicas |
| `subscription-jobs.js` | `SUBSCRIPTION_JOB_INTERVAL_SECONDS` (default `60s`) / `2m` lease | Refresh menu statuses, book missing jobs, create `SubscriptionCycle` rows, sync gateway state | Atomic `SubscriptionJob` lease; up to 8 retries (24 for unknown gateway outcome) |
| `payment-reconciliation.js` | `PAYMENT_RECONCILE_INTERVAL_SECONDS` (default `60s`) | Reconcile due `PaymentJob` records (payments/refunds) against Razorpay | Starts whenever Razorpay keys are present (even if new online payments are toggled off!) |

## 3. Privacy-Safe Logging & Alerting Signals

Pino structured JSON logs (`X-Request-ID` correlation) redact passwords, tokens, cookies, CSRF tokens, authorization headers, emails, phone numbers, and MongoDB URIs. **Never log:** request bodies, payment payloads, delivery proof codes, full customer addresses, support message bodies, or live GPS coordinates.

### Recommended Alerts (Configure in Hosting / Log Drain)
| Signal | Threshold / Condition | First Response |
| --- | --- | --- |
| **API outage** | `/health/ready` non-200 for > 2 min | Check Render logs, MongoDB Atlas status, recent deploy |
| **Database disconnected** | Log `"MongoDB disconnected"` / `503 DATABASE_UNAVAILABLE` | Check Atlas status, IP allowlist, connection pool saturation |
| **Elevated 5xx rate** | > 2% of requests over 5 min | Filter logs by `requestId` & `code`; halt further promos |
| **Webhook signature failures** | Repeated `PAYMENT_SIGNATURE_INVALID` (`400`) | Verify `RAZORPAY_WEBHOOK_SECRET` and raw-body proxy integrity |
| **Payment reconciliation backlog** | Pending `PaymentJob` / `WebhookEvent` growing > 15 min | Inspect `Admin > Payments` exception queue; check Razorpay status |
| **Subscription job exhaustion** | `SubscriptionJob.status == "exhausted"` > 0 | Inspect `lastError` code (never blind-replay charges!) |
| **Inventory discrepancy** | `npm --prefix server run inventory:check` reports `Differences > 0` | Freeze affected SKUs; audit `StockMovement` ledger (never edit history) |
| **Stuck checkout holds** | `CheckoutSession` `status: "HELD"` past `expiresAt` > 10 min | Confirm `inventory-jobs` loop is active; inspect logs for lock/tx errors |

## 4. Safe Incident Shutoffs (Without Losing Obligations)

When an incident affects a live flow, disable **new** intake via env vars in Render and restart — existing obligations remain safely tracked:
- **Stop new online payments:** set `PAYMENTS_ONLINE_ENABLED=false` (existing Razorpay webhooks and reconciliation keep running while `RAZORPAY_*` keys stay set).
- **Stop new COD orders:** set `ORDER_COD_ENABLED=false`.
- **Stop new subscriptions:** set `SUBSCRIPTIONS_ENABLED=false` and `SUBSCRIPTIONS_AUTO_BILLING_ENABLED=false` (existing subscription jobs keep reconciling safely).
- **Stop live GPS sharing:** set `DELIVERY_TRACKING_ENABLED=false`.
- **Stop exports / attachments / push / email reminders:** set `ADMIN_REPORTS_ENABLED`, `SUPPORT_ATTACHMENTS_ENABLED`, `NOTIFICATIONS_PUSH_ENABLED`, `NOTIFICATIONS_EMAIL_ENABLED` to `false`.

## 5. Backup Strategy & Proposed Targets

> **Note:** Proposed RPO/RTO targets below are **unvalidated** until a timed restore drill is completed against an isolated Atlas M10+ recovery cluster.

- **Database (MongoDB Atlas M10+ recommended):**
  - Automated continuous/snapshot backups (hourly snapshots retained 7 days, daily snapshots retained 30 days, monthly snapshots retained 12 months).
  - Encryption at rest (Atlas default) + restricted IAM access.
  - **Proposed RPO:** `≤ 1 hour` (snapshot) / `≤ 5 min` (with continuous cloud backup).
  - **Proposed RTO:** `≤ 60 minutes` (restore to isolated cluster + update URI + verify `/health/ready`).
- **Atlas M0 fallback limitation:** M0 free tier does **not** include managed continuous backups or point-in-time restore. For demo/dev only, periodic `mongodump --archive --gzip` stored **outside Git** in encrypted private storage may be used.
- **Public media (Cloudinary):** Maintain original licensed assets in private source storage; keep separate folders/clouds per environment.
- **Private files (MongoDB TTL artifacts: `AdminReport`, `DataExportRequest`, `SupportAttachment`):** Covered by MongoDB backups; enforce TTL expiration so stale exports/evidence purge automatically.

## 6. Isolated Restore Verification Drill

**Never restore directly over production.** Test quarterly (and before commercial launch) into a separate recovery database/cluster:
1. Restore snapshot into an isolated cluster with **all outbound keys removed/disabled** (`SMTP`, `RAZORPAY_*`, `NOTIFICATIONS_*`).
2. Verify document counts across `users`, `orders`, `payments`, `refunds`, `stockbatches`, `stockmovements`, `subscriptions`, and `auditevents`.
3. Confirm indexes exist (`npm --prefix server run db:indexes` check or `getIndexes()`).
4. Run `npm --prefix server run inventory:check` (expect `Differences: 0`).
5. Confirm API boots and `/api/v1/health/ready` returns `200`.
6. Record measured restore duration against target RTO and destroy the temporary recovery cluster afterward.

## 7. Application Rollback Procedure

1. Identify the last known-good Git commit / Render deploy ID.
2. Confirm schema compatibility (Phase 11–18 additive collections/indexes are backward-compatible unless a destructive migration was run).
3. Roll back the Render service (or Vercel deployment) to the previous immutable build.
4. Verify `GET /api/v1/health/ready` returns `200`.
5. Spot-check pending `PaymentJob`, `WebhookEvent`, and `SubscriptionJob` records.
6. **CRITICAL:** Do **not** restore an older MongoDB snapshot as part of a routine app rollback — that would erase valid orders, payments, refunds, and audit history committed after the snapshot. Use forward-fix scripts and financial reconciliation instead.
