# Phase 17 — Application Security Audit & Threat Model

> **Scope & Safety Boundary:** All checks in this audit were performed strictly against the local repository (`c:\Users\sumit\Downloads\foodbox_fixed`), local automated tests, synthetic test fixtures, and static/dependency scans. No active scanning, penetration testing, fuzzing, or load testing was performed against the live Vercel demo URL (`https://foodbox-two.vercel.app/`). This document does **not** constitute formal security certification or compliance.

## 1. Threat Model

### Trust Boundaries
1. **Browser / Public Internet → Vercel Static Frontend (`vercel.json`)**: Untrusted client input, browser storage (`localStorage`), URL query parameters, third-party Razorpay Checkout script.
2. **Browser / Partner / External Webhook → Express 5 API (`/api/v1`)**: Untrusted JSON/binary payloads, cookies, CORS `Origin`, CSRF token, `Idempotency-Key`, and `X-Razorpay-Signature` HMAC over raw bytes.
3. **API Services → MongoDB Replica Set (`commerceTransaction` / `stockTransaction`)**: Internal consistency boundary enforcing unique indexes, optimistic `__v` concurrency, immutable orders/audit logs, and server-side RBAC/ownership filters.
4. **API Services → External Providers (Razorpay, SMTP, Google OIDC, Cloudinary, Web Push)**: Outbound HTTP boundary with timeouts, disabled redirects, HMAC verification, and SSRF protections.

### Roles & Assets Protected
- **Anonymous**: Public published catalogue, weekly menus, published box plans, help articles, public review summaries, PIN code serviceability. No batches, suppliers, costs, drafts, or personal data.
- **CUSTOMER**: Own profile, sessions, addresses, cart, wishlist, checkouts, orders, receipts, subscriptions, verified reviews, notifications, and support tickets (excluding `internal: true` notes).
- **DELIVERY_AGENT**: Own agent profile (cannot self-modify zones, `accountStatus`, role, or capacity), assigned deliveries, opt-in tracking during `PICKED_UP` only, single-use COD collection, own cash custody ledger.
- **ADMIN (with granular `StaffProfile` permissions)**: Deny-by-default once any `StaffProfile` exists. Separated read/mutation permissions across catalogue, inventory, orders, payments, refunds, dispatch, cash custody, reviews, support, help, reports, staff, and settings.
- **Critical Assets**: Credentials (Argon2id hashes), HttpOnly JWT/refresh cookies, `AUTH_SECRET`, `DELIVERY_PROOF_SECRET`, Razorpay keys/webhook secret, MongoDB connection string, customer PII, order/payment/refund ledgers, ingredient stock batches, private CSV reports, and private support attachments.

## 2. OWASP ASVS 5.0 & API Security Top 10 (2023) Mapping

| Area | Control in FOODBOX | Verification Status |
| --- | --- | --- |
| **API1:2023 Broken Object Level Auth** | Customer reads/writes scoped by `user: req.auth.user.id` in DB queries; agent assignments scoped by `agent: userId`; `requireOwnership` returns `404` on foreign records. | Verified by unit/source audit; replica-set multi-user isolation tests **blocked** (`FOODBOX_TEST_MONGODB_URI` unset). |
| **API2:2023 Broken Authentication** | Argon2id password hashes, HttpOnly `SameSite=Lax` cookies (`__Host-` prefix in prod), rotating refresh tokens, `RecentReauth` proof for high-risk account actions, Google OIDC without email matching. | Unit/foundation checks passed; live MongoDB auth/session rotation tests **blocked**. |
| **API3:2023 Broken Object Property Level Auth** | Strict Zod schemas (`z.strictObject`) reject unknown/forbidden fields; `User` hides `passwordHash` and `sessionVersion`; `AuditEvent` stores field names only; settings reject secret keys. | Verified in `foundation.test.js`, `admin-ops-rules.test.js`, and `security-regression.test.js`. |
| **API4:2023 Unrestricted Resource Consumption** | Express JSON body limit (`32kb` default, `256kb` admin/cart routes), raw upload size limits, `express-rate-limit` per IP, bounded pagination/date ranges/report rows. | Runtime `413 PAYLOAD_TOO_LARGE` verified in `security-regression.test.js`. Multi-instance shared rate-limit store remains a known limitation. |
| **API5:2023 Broken Function Level Auth** | Server-side `requireRole` + `attachStaffContext` + `requirePermission`; **Fixed `SEC-17-01`** on legacy `/admin/reviews`. | Verified in `security-regression.test.js` (`CATALOGUE_INVENTORY_MANAGER` denied `403 FORBIDDEN`). |
| **API6:2023 Sensitive Business Flow Abuse** | Server-recalculated integer paise pricing, `Idempotency-Key` on critical mutations, atomic `commerceTransaction`, single active assignment partial unique index, **Fixed `SEC-17-03`** proof-of-delivery bypass. | Static + unit verified; concurrent replica-set race tests **blocked**. |
| **API7:2023 Server-Side Request Forgery** | Razorpay calls target fixed `https://api.razorpay.com/v1` with `redirect: "error"`. Web Push `validatePushEndpoint` blocks non-HTTPS/private/loopback/link-local hosts; **Fixed `SEC-17-08`** bracketed/IPv4-mapped IPv6 bypass. | Runtime unit tests verified in `security-regression.test.js`. |
| **API8:2023 Security Misconfiguration** | Helmet headers, `Cache-Control: no-store`, `x-powered-by` disabled, Swagger disabled in production, CORS allowlist + CSRF origin/token check, **Fixed `SEC-17-06`** `vercel.json` HSTS & `Permissions-Policy`. Risky flags default to `false`. | Runtime headers verified in `security-regression.test.js`. |
| **API9:2023 Improper Inventory Management** | `foundation.test.js` enforces exact parity between registered Express routes, `server/src/docs/operations.js`, and `errorStatus` in `errors.js`. | Verified by `foundation.test.js`. |
| **API10:2023 Unsafe Consumption of APIs** | Razorpay API responses parsed through Zod; webhooks verify HMAC-SHA256 via `timingSafeEqual` over raw bytes before JSON parsing; `rzp_live_` rejected outside production. | Runtime HMAC & env checks verified in `security-regression.test.js`. Real Razorpay test-mode run pending. |

## 3. Findings & Remediation Register

| Finding ID | Severity | Module / File | Root Cause & Impact | Fix Implemented | Regression Test | Status |
| --- | --- | --- | --- | --- | --- | --- |
| **SEC-17-01** | **High** | `server/src/routes/private.js`, `server/src/routes/admin-catalog.js` | Legacy `GET /api/v1/admin/reviews` and `PATCH /api/v1/admin/reviews/:id` were mounted behind `catalogueGuard` (`catalogue.read` / `catalogue.write`) instead of `reviews.moderate`, letting `CATALOGUE_INVENTORY_MANAGER` moderate reviews without permission. Legacy `PATCH` also skipped `recordAudit` context. | Removed `"/reviews"` from `catalogueGuard`, added `admin.use("/reviews", requirePermission("reviews.moderate"))`, and passed `{ actor, requestId }` into `moderateReview`. | `server/test/security-regression.test.js` (`SEC-17-01`) | **Fixed** |
| **SEC-17-02** | **High** | `server/src/models/audit-event.js` | Phase 13 delivery services emitted `AuditEvent` records with `resourceType: "DELIVERY_ASSIGNMENT"` and actions `"RECORDED"`, `"DISPUTED"`, `"REASSIGNED"`, `"COLLECTED_BY_AGENT"`, and `"DELIVERY_EXCEPTION_*"`, which were missing from `auditResources` / `auditActions`. Valid transactional assignments, reassignments, agent COD collections, exception resolutions, and cash handovers threw `ValidationError` and rolled back. | Added `"DELIVERY_ASSIGNMENT"` to `auditResources` and all missing action enum values to `auditActions`. | `server/test/security-regression.test.js` (`SEC-17-02`, including static check of all service literals) | **Fixed** |
| **SEC-17-03** | **High** | `server/src/services/delivery-agent.js` | `completeAssignment` checked `if (config.deliveryOps?.proofCodeEnabled && !exceptionNote)`. Any delivery agent supplying an arbitrary `exceptionNote` could silently bypass the required 6-digit HMAC delivery verification code without admin approval. | Removed `&& !exceptionNote` so `verifyAndConsumeProofCode` always runs when `proofCodeEnabled` is `true`. Unverifiable handoffs must follow `failAssignment` + admin exception resolution. | `server/test/security-regression.test.js` (`SEC-17-03`) | **Fixed** |
| **SEC-17-04** | **Medium** | `server/src/middleware/json-only.js` | `imageUpload` only exempted `/admin/media`, even though `app.js` exempted `/support/tickets/:id/attachments`. Valid binary image uploads to support tickets failed with `415 UNSUPPORTED_MEDIA_TYPE`. | Extended `imageUpload` regex to `/^\/(?:admin\/media\|support\/tickets\/[^/]+\/attachments)\/?$/i`. | `server/test/security-regression.test.js` (`SEC-17-04` live HTTP test) | **Fixed** |
| **SEC-17-05** | **Medium** | `src/context/AuthProvider.jsx` | Signing out, losing a session, or switching users did not clear the in-memory TanStack Query cache (`queryClient`), risking stale private query data surviving across accounts in the same browser tab. | Imported `queryClient` and called `queryClient.clear()` in `apply` (on anonymous or user ID change) and in `onSessionLost`. | `server/test/security-regression.test.js` (`SEC-17-05`) | **Fixed** |
| **SEC-17-06** | **Medium** | `vercel.json` | Static frontend deployment headers lacked `Permissions-Policy` and `Strict-Transport-Security`. | Added `Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=(self)` and `Strict-Transport-Security: max-age=31536000; includeSubDomains` (without `preload` pending owner decision). | `server/test/security-regression.test.js` (`SEC-17-06`) | **Fixed** |
| **SEC-17-07** | **High (Dev/Transitive)** | Root `package-lock.json` | `npm audit` reported **13 vulnerabilities** (2 critical, 7 high, 2 moderate, 2 low) in root dev/transitive tooling (`vite`, `cross-spawn`, `zod`, `esbuild`, `postcss`, `js-yaml`, `brace-expansion`, `browserslist`, `nanoid`, `source-map-js`, `semver`, `@babel/core`, `baseline-browser-mapping`). `server/` reported **0 vulnerabilities**. | Executed non-breaking `npm audit fix` (without `--force`). Re-audit confirmed **0 vulnerabilities** in root and **0** in `server/`. | `npm audit` + full `npm test` & `npm run build` | **Fixed** |
| **SEC-17-08** | **High** | `server/src/services/notifications.js` | Node's `new URL("https://[::1]/").hostname` returns bracketed `"[::1]"`, bypassing `BLOCKED_HOSTS` and `isIP(host) === 6`. IPv4-mapped IPv6 (`::ffff:127.0.0.1`, `::ffff:7f00:1`) and `::` were also not blocked in `validatePushEndpoint`. | Stripped brackets before host/IP checks and added `isPrivateIpv6` covering `::1`, `::`, `fe80:`, `fc`, `fd`, and both dotted/hex `::ffff:` IPv4-mapped forms, plus `.localhost` suffix. | `server/test/security-regression.test.js` (`SEC-17-08`) | **Fixed** |

## 4. Clean Static Scans Confirmed
- **Tracked secrets check (`git ls-files`)**: `0` tracked `.env`, `.pem`, `.key`, `.mail`, or credential files.
- **Dangerous sinks**:
  - Frontend: `0` `dangerouslySetInnerHTML`, `innerHTML`, `eval(`, or `VITE_*SECRET*`; only 3 safe `localStorage.setItem` calls (`ThemeContext.jsx`, `guest-cart-store.js`).
  - Backend: `0` `eval`, `child_process`, `execSync`, or `console.log`. `rzp_live_` appears only in `server/src/config/env.js` validation checks.
- **Production bundle scan (`dist/assets/*.js`)**: `0` references to `RAZORPAY_KEY_SECRET`, `AUTH_SECRET`, `MONGODB_URI`, `VAPID_PRIVATE_KEY`, `DELIVERY_PROOF_SECRET`, `CLOUDINARY_API_SECRET`, or `SMTP_PASSWORD`.

## 5. Remaining Open Risks & Deferred Controls
1. **Replica-set integration, multi-user isolation, and race/concurrency tests** cannot execute until `FOODBOX_TEST_MONGODB_URI` points to a disposable MongoDB replica set.
2. **Playwright E2E tests** and **isolated local load tests** remain unexecuted for the same reason.
3. **Real Razorpay test-mode checkout/webhook/refund/subscription verification** has not been run against a live Razorpay test account.
4. **Admin MFA (second factor)** is not implemented yet (`docs/17-ACCOUNT-SECURITY.md#known-gaps`).
5. **Distributed rate-limit store**: `express-rate-limit` uses in-process memory; horizontal scaling requires Redis or edge rate limiting.
6. **Code coverage**: Formal branch/line coverage percentage has not been measured yet.
7. **DNS rebinding defense** for Web Push outbound requests: `validatePushEndpoint` validates URL syntax and literal IPs; when `NOTIFICATIONS_PUSH_ENABLED=true` is enabled in production, outbound dispatch should also pin resolved DNS IPs before connecting.
8. **CSP `unsafe-inline` for `style-src` in `vercel.json`**: Kept to avoid breaking inline style attributes used by Framer Motion / UI libraries; tighten via nonces/hashes when feasible.
9. **Large static image asset**: `public/family-feast.png` (`10.3 MB`) remains flagged from Phase 16 for asset optimization.
