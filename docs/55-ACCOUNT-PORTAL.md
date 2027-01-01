# Customer account portal architecture (Phase 12)

Phase 12 unifies all customer-facing account functionality under `/account/*` while preserving full backwards compatibility with `/dashboard*`.

## Portal architecture

```mermaid
flowchart LR
  UI["React AccountLayout (/account/*)"] -->|/api/v1/users/me/*| ME["routes/account.js (accountMeRoutes)"]
  UI -->|/api/v1/auth/*| AUTH["routes/account.js (accountAuthRoutes)"]
  ME --> DASH["account-dashboard.js (read-only)"]
  ME --> SEC["account-security.js"]
  AUTH --> SEC
  DASH --> DB[("MongoDB Replica Set")]
  SEC --> DB
  ME --> REUSE["Existing orders, wishlist, addresses, subscriptions, payments"]
```

## Routes

| Route | Component | Backing API |
| --- | --- | --- |
| `/account` | `AccountOverviewPage` | `GET /api/v1/users/me/dashboard` |
| `/account/profile` | `AccountProfilePage` | `PATCH /api/v1/users/me`, `POST /api/v1/auth/reauthenticate`, `/email-change/*` |
| `/account/orders` | `OrderHistory` | `GET /api/v1/orders` |
| `/account/orders/:number` | `OrderDetailsPage` | `GET /api/v1/orders/:number` |
| `/account/subscriptions` | `SubscriptionsPage` | `/api/v1/subscriptions/*` |
| `/account/wishlist` | `WishlistPanel` | `/api/v1/wishlist/*` |
| `/account/addresses` | `AddressBook` | `/api/v1/users/me/addresses/*` |
| `/account/payments` | `AccountPaymentsPage` | `GET /api/v1/users/me/payments`, `/orders/:number/invoice` |
| `/account/preferences` | `AccountPreferencesPage` | `/api/v1/users/me/preferences`, `/communication-preferences`, `/recommendations` |
| `/account/security` | `AccountSecurityPage` | `/api/v1/auth/sessions`, `/change-password`, `/logout-all`, `/google/link` |
| `/account/privacy` | `AccountPrivacyPage` | `/api/v1/users/me/data-exports*`, `/closure-requests*` |

## Security and privacy controls

- **Owner scoping:** Every query filters by `req.auth.user.id` derived from the verified HttpOnly session cookie. Arbitrary user IDs are never accepted from the browser.
- **Mass assignment protection:** Strict Zod schemas reject unexpected fields (`role`, `emailVerified`, `status`, financial fields).
- **Recent reauthentication:** High-risk actions (`email-change/request`, `data-exports`, `closure-requests`) require a short-lived server-side `RecentReauth` proof bound to `(user, session, sessionVersion)`.
- **Verified email changes:** Stored as hashed single-use tokens in `EmailChangeRequest` with TTL expiration. Completing a change bumps `sessionVersion`, revokes all sessions, clears reauth proofs, and records `EMAIL_CHANGED`.
- **Optional phone field:** No SMS/OTP provider is configured; phone numbers are stored normalized as unverified contact fields (`phoneVerified: false`) and never used for login or recovery.
- **Data exports:** Disabled by default (`ACCOUNT_DATA_EXPORT_ENABLED=false`). When enabled, exports use an explicit allowlist excluding password hashes, tokens, secrets, and raw gateway payloads, served with `Cache-Control: no-store` and purged by MongoDB TTL.
- **Account closure:** Disabled by default (`ACCOUNT_CLOSURE_ENABLED=false`). Never performs an immediate hard delete; checks active orders, open checkouts, active subscriptions, pending payments, and open refunds first.
