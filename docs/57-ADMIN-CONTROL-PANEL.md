# Admin Control Panel & Business Intelligence (Phase 14)

Phase 14 turns `/admin` into FOODBOX's unified operations and business intelligence console, integrating Phases 01–13 behind granular, deny-by-default staff permissions.

## Architecture

```mermaid
flowchart TB
  UI[Admin Console /admin/*] -->|Session + CSRF| Auth[requireRole ADMIN + attachStaffContext]
  Auth --> Perm[requirePermission deny-by-default]
  Perm --> Ops[admin-ops.js: Staff, Customers, Audit, Settings, Health]
  Perm --> Analytics[admin-analytics.js: Read-only Aggregations & Exception Queue]
  Perm --> Reports[admin-reports.js: Private CSV Export + Formula Neutralization]
  Perm --> Domain[Existing Services: Catalogue, Inventory, Orders, Payments, Subscriptions, Dispatch]
  Ops --> DB[(MongoDB)]
  Analytics --> DB
  Reports --> DB
  Domain --> DB
```

## Granular Staff Permission Model

Preserves the three core roles (`CUSTOMER`, `ADMIN`, `DELIVERY_AGENT`) and adds `StaffProfile` records for `ADMIN` accounts:

| Profile | Capabilities |
| --- | --- |
| `OWNER` | All administrative permissions, including `staff.manage` and `settings.write` |
| `OPERATIONS_MANAGER` | Dashboard, analytics, orders, stock issue, delivery/dispatch, cash reconciliation, subscriptions, ops reports, audit read |
| `CATALOGUE_INVENTORY_MANAGER` | Dashboard, analytics, catalogue write/publish, inventory write/issue, coupons, subscriptions/menus, ops reports |
| `FINANCE_MANAGER` | Dashboard, analytics, orders/customers read, payments reconcile, refunds create, cash reconcile, finance reports, audit read |
| `READ_ONLY_ANALYST` | Read-only access to dashboard, analytics, catalogue, inventory, orders, customers, payments, coupons, subscriptions, delivery, reports list (no mutations or exports) |

### Security Rules
- **Fail-closed initialization:** Before any `StaffProfile` document exists, legacy bootstrapped `ADMIN` accounts act as `OWNER` for backwards compatibility. Once any `StaffProfile` is created, every `ADMIN` account without an active `StaffProfile` is denied by default.
- **No self-escalation or delegation beyond authority:** Staff cannot modify their own permissions, deactivate themselves, or grant permissions they do not hold.
- **Last-owner guard:** The final active `OWNER` cannot be demoted or deactivated.
- **Immediate revocation:** Permission changes and staff deactivation increment `sessionVersion` and revoke all active sessions atomically inside `commerceTransaction`.
- **Recent reauthentication:** Required for granting `OWNER` / `staff.manage` / `settings.write` and for staff deactivation.

## Financial & Operational Metric Definitions

All monetary values are integer paise (`INR`), computed using `Asia/Kolkata` calendar day boundaries (`[startAt, endAt)` in UTC).

- **Accepted Order Value:** Sum of immutable `Order.pricing.totalMinor` where `confirmedAt` falls in the period (excludes unpaid `pending_payment` drafts).
- **Gross Collections:** Distinct verified online `Payment.capturedMinor` (`capturedAt`) plus actual `CodCollection.amountMinor` (`collectedAt`). Excludes pending authorizations, extra-charge duplicates, and cash handovers.
- **Processed Refunds:** Sum of verified `Refund.amountMinor` (`status: "processed"`, excluding extra-charge refunds) by `processedAt`. Historical-order refunds processed today appear in today's window.
- **Net Collections:** `grossCollectionsMinor - processedRefundsMinor`. Can legitimately be negative. **Not** accounting revenue or profit.
- **Average Order Value:** `acceptedOrderValueMinor / confirmedOrders` (`null` when denominator is zero).
- **Outstanding COD:** Point-in-time sum of unpaid non-cancelled COD orders.
- **Unreconciled Cash:** `CodCollection` receipts not yet referenced by a `RECONCILED` `CashHandover`.
- **Profitability / Gross Margin / Conversion Funnel:** Explicitly reported as **unavailable** until complete cost/fee accounting and first-party visit instrumentation exist.

## Private CSV Reports & Export Security

- Disabled by default (`ADMIN_REPORTS_ENABLED=false`).
- Supports `orders`, `order_values`, `collections`, `refunds`, `cod_collections`, `cash_handovers`, `products`, `inventory_movements`, `ingredient_forecast`, `subscriptions`, `delivery_performance`, and `audit_history` in CSV format.
- **OWASP CSV Injection neutralization:** Leading `=`, `+`, `-`, `@`, `\t`, `\r` (including after leading whitespace) are prefixed with `'`, control characters are stripped, and RFC-4180 quoting is applied.
- **Access revalidation:** Every create, status read, and download revalidates `reports.read`, the report's required export permission (`reports.export.ops` / `reports.export.finance` / `audit.read`), and requester ownership (unless `staff.manage` or `audit.read`).
- **Private TTL storage:** Stored in `AdminReport` with `content` excluded from default projections (`select: false`) and auto-purged via MongoDB TTL index on `expiresAt`.

## Audit History & Business Settings

- `AuditEvent` supports `STAFF`, `CUSTOMER`, `REPORT`, `SETTINGS`, `DELIVERY_AGENT`, `CASH_HANDOVER`, and `CLOSURE_REQUEST` resources. No API endpoint permits editing or deleting audit events.
- `BusinessSettings` is a strict allowlist (display/invoice/support metadata, policy cutoffs, default low-stock threshold) with optimistic concurrency (`version` -> `409`) and append-only `BusinessSettingsHistory`. Secrets, database URIs, Razorpay keys, webhook secrets, and raw environment variables are rejected as unknown fields.

## Environment Variables

| Variable | Default | Range | Purpose |
| --- | --- | --- | --- |
| `ADMIN_REPORTS_ENABLED` | `false` | `true` / `false` | Enables private CSV report generation |
| `ADMIN_ANALYTICS_MAX_RANGE_DAYS` | `366` | `1–730` | Maximum selectable analytics/report range |
| `ADMIN_REPORT_MAX_ROWS` | `10000` | `100–50000` | Maximum rows per CSV artifact |
| `ADMIN_REPORT_TTL_MINUTES` | `60` | `5–1440` | Lifetime before report artifact expiry and purge |

## Honest Limitations

- MongoDB replica-set integration tests and Playwright E2E tests require `FOODBOX_TEST_MONGODB_URI` pointing to a disposable replica set.
- XLSX exports are intentionally omitted in favor of hardened CSV to avoid extra parser/serializer dependencies.
- Profit/margin and storefront conversion funnel metrics remain explicitly unavailable until source data exists.
- Single-approver staff operations do not simulate dual-control approval.
