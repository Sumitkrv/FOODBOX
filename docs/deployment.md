# FOODBOX — Deployment & Infrastructure Guide (Phase 18)

> **Important:** This guide documents the repository-level deployment configuration prepared during Phase 18. **No paid plan, production database, DNS change, or live backend deployment has been created automatically.**

## 1. Recommended Production Architecture

```mermaid
flowchart TB
  U[Customer / Staff / Agent Browser] -->|HTTPS| V[Vercel Static Frontend: React 19 + Vite 7]
  U -->|HTTPS + HttpOnly cookies + CSRF| R[Render Web Service: Node 20 + Express 5]
  V -.optional same-site custom domain.-> R
  R -->|TLS + transactions + rs| M[(MongoDB Atlas Replica Set)]
  R -->|DB-leased background jobs| J[In-process Durable Job Loops]
  J --> M
  R -.optional SMTP.-> E[Transactional SMTP Provider]
  R -.optional OIDC.-> G[Google OAuth]
  R -.optional public media.-> C[Cloudinary]
  R -.Test Mode first.-> P[Razorpay REST API]
  P -->|Signed raw-byte webhook| R
```

### Why one modular monolith?
- FOODBOX already uses MongoDB transactions (`commerceTransaction`, `stockTransaction`), database-backed job leases (`OrderEmail`, `SubscriptionJob`, `PaymentJob`, DB-derived `sweepInventory`), and graceful `SIGINT`/`SIGTERM` shutdown.
- No extra microservices or paid queues are required at launch scale.
- **Note on hosting plan:** Because order email dispatch, inventory hold expiry, payment/refund reconciliation, and subscription cycle scheduling run inside the API process, a **non-sleeping host** (e.g., Render `starter` or equivalent always-on container) is required for real operations. Do **not** rely on free-tier sleeping instances or synthetic keep-alive traffic for scheduled billing or payment reconciliation.

## 2. Environment Separation

| Environment | Hosting | Database | Payments | Email | Safety Boundary |
| --- | --- | --- | --- | --- | --- |
| **Development** | Local Vite (`:5173`) + API (`:4000`) | Local `mongod --replSet rs0` (`:27018`, `foodbox_dev`) | Off or `rzp_test_` only | `preview` (`server/.mail`) or Mailpit | `env.js` blocks `rzp_live_` outside `production` |
| **Test / CI** | GitHub Actions / local test runner | Disposable `rs0` container (`foodbox_*_test_*` auto-dropped) | `server/test-support/fake-razorpay.js` | Captured in memory | No prod credentials, no real customer records |
| **Staging** | Separate Vercel Preview + Render Staging | Separate Atlas cluster/DB (`foodbox_staging`) | Razorpay **Test Mode** only | Verified SMTP to test recipients | Explicit smoke tests prior to production |
| **Production** | Approved Vercel Prod + Render Prod | Dedicated Atlas cluster (`foodbox_prod`, least-privilege user, backups) | Disabled until owner approval + merchant readiness | Verified SMTP with domain auth (SPF/DKIM/DMARC) | Manual promotion only + owner approval |

## 3. Domain, HTTPS, Cookies & Origin Strategy

FOODBOX uses **HttpOnly `SameSite=Lax` cookies** with the `__Host-foodbox-*` prefix in production, plus origin validation and CSRF tokens bound to the session.

- **Recommended (strongly preferred):** Put frontend and API on the **same site** under an owner-controlled domain (e.g. `https://www.example.com` and `https://api.example.com`), OR proxy `/api/*` from the frontend origin to the API origin.
  - Same-origin/same-site ensures `SameSite=Lax` cookies work reliably across modern browsers without third-party cookie blocking.
- **Separate default domains (`*.vercel.app` and `*.onrender.com`)** are **cross-site** from the browser's perspective! `SameSite=Lax` cookies will **not** be sent on cross-site XHR/fetch requests. Do **not** weaken cookie security (`SameSite=None` without reviewing CSRF/browser deprecation) just to use default free subdomains in commercial production.
- **Razorpay webhooks:** Point Razorpay directly to the API's webhook endpoint (`https://<api-origin>/api/v1/payments/razorpay/webhook`) so the raw bytes reach Express before JSON parsing and HMAC-SHA256 verification succeeds.
- **Proxy hops:** Set `TRUST_PROXY_HOPS=1` on Render (so `req.ip` and rate limits see the real client IP behind one proxy layer). Never set `TRUST_PROXY_HOPS` higher than the actual number of trusted proxies.
- **CORS:** Set `CORS_ORIGINS` to the exact comma-separated HTTPS storefront origins (no trailing slashes, no wildcards). Set `APP_ORIGIN` to the canonical storefront HTTPS origin.

## 4. Environment Variables

Complete annotated templates live in:
- Frontend: [`.env.example`](../.env.example) (`VITE_API_BASE_URL`, `FOODBOX_API_TARGET` — **never put secrets in `VITE_*`!**)
- Backend: [`server/.env.example`](../server/.env.example)

Summary of required production backend variables (enter ONLY in the host's secret store / Render Dashboard):
- **Core:** `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=4000`, `LOG_LEVEL=info`, `TRUST_PROXY_HOPS=1`
- **Database:** `MONGODB_URI` (Atlas SRV with TLS and least-privilege user), `MONGODB_DB_NAME`
- **Auth & Origin:** `AUTH_SECRET` (32+ random bytes base64url), `APP_ORIGIN` (`https://...`), `CORS_ORIGINS` (`https://...`), `AUTH_EMAIL_MODE=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`
- **Commercial Tax:** `CHECKOUT_TAX_MODE` (`inclusive` or `additional`; if `additional`, also set `CHECKOUT_ITEM_TAX_BPS` and `CHECKOUT_DELIVERY_TAX_BPS` confirmed by your accountant)
- **Feature flags (default `false` in `render.yaml` & `env.js`):**
  - `ORDER_COD_ENABLED`, `PAYMENTS_ONLINE_ENABLED`, `SUBSCRIPTIONS_ENABLED`, `SUBSCRIPTIONS_AUTO_BILLING_ENABLED`
  - `ACCOUNT_DATA_EXPORT_ENABLED`, `ACCOUNT_CLOSURE_ENABLED`
  - `DELIVERY_TRACKING_ENABLED`, `DELIVERY_AGENT_COD_ENABLED`, `DELIVERY_PROOF_CODE_ENABLED` (needs 32+ char `DELIVERY_PROOF_SECRET`)
  - `ADMIN_REPORTS_ENABLED`, `NOTIFICATIONS_EMAIL_ENABLED`, `NOTIFICATIONS_PUSH_ENABLED` (needs `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY`), `SUPPORT_ATTACHMENTS_ENABLED`
- **Key generation:**
  ```powershell
  node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
  ```
- **Rotation:** Generate separate secrets per environment. Rotating `AUTH_SECRET` invalidates active access tokens and CSRF bindings (coordinate during a maintenance window with owner approval). Never rotate live Razorpay or MongoDB credentials without staged coordination.

## 5. MongoDB Atlas Setup

1. Create a **transaction-capable replica set** cluster (M0 supports replica-set transactions for demo/low-volume testing, but lacks full point-in-time managed backups and private networking — **use M10+ for commercial production**).
2. Create a dedicated least-privilege database user (`readWrite` on `foodbox_prod` only — never reuse admin/root credentials).
3. Restrict Network Access to your API host's static outbound IP addresses / VPC peering / PrivateLink. Do **not** leave `0.0.0.0/0` enabled in commercial production.
4. Ensure TLS is enforced (`mongodb+srv://...` enables TLS by default).
5. **Never** connect `FOODBOX_TEST_MONGODB_URI` or demo seed scripts to staging/production databases.

## 6. Database Indexes, Migrations & Admin Bootstrap

Indexes are disabled on startup (`autoIndex: false`, `autoCreate: false`) so schema changes never run unexpectedly in production.

```bash
# 1. Take a verified Atlas snapshot before any migration.
# 2. Run idempotent index creation against the target environment:
npm --prefix server run db:indexes

# 3. Verify existing migration scripts only when upgrading older schemas:
#    db:accounts, db:catalog, db:inventory, db:delivery
#    (Always run on a staging clone first.)

# 4. Provision the first OWNER admin interactively (never hardcoded passwords):
npm --prefix server run admin:bootstrap
# The script requires a TTY, prompts to re-type MONGODB_DB_NAME, reads password silently (8+ chars),
# hashes with Argon2id, and records a security event.
```

**Demo seeding:** `npm --prefix server run seed` refuses to run when `NODE_ENV=production` or when `MONGODB_DB_NAME` looks like a production name.

## 7. Docker & Local Compose

Files added in Phase 18:
- [`server/Dockerfile`](../server/Dockerfile) — multi-stage `node:20-bookworm-slim` (glibc for `@node-rs/argon2` and `sharp`), non-root `node` user, `HEALTHCHECK` against `/api/v1/health/live`, zero embedded secrets.
- [`server/.dockerignore`](../server/.dockerignore) & [`.dockerignore`](../.dockerignore)
- [`docker-compose.yml`](../docker-compose.yml) — local `mongo:8.0` (`rs0` on `127.0.0.1:27019`), `axllent/mailpit:v1.21` (`127.0.0.1:8025` UI / `1025` SMTP), and `api` (`127.0.0.1:4000`).

```powershell
# Start Docker Desktop first, then:
$env:AUTH_SECRET = node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
docker compose up --build

# Stop cleanly (preserves MongoDB data volume):
docker compose down

# Destructive reset (deletes local Compose database volume):
docker compose down -v
```

> **Verification status:** Docker Desktop daemon was not running on this machine during Phase 18, so `docker build` / `docker compose up` have **not** yet been executed locally.

## 8. Hosting Blueprints & CI/CD

- **Frontend (Vercel):** [`vercel.json`](../vercel.json) enforces `Referrer-Policy`, `X-Content-Type-Options`, `Permissions-Policy`, `Strict-Transport-Security`, CSP (`frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`), and SPA rewrites excluding `/api/`.
- **Backend (Render):** [`render.yaml`](../render.yaml) configures `foodbox-api` with `runtime: docker`, `autoDeploy: false`, `healthCheckPath: /api/v1/health/ready`, all risky flags `false`, and all secrets `sync: false`.
- **CI (GitHub Actions):** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs `lint`, `npm test`, `npm audit --audit-level=high` (root & `server/`), `npm run build`, and full `npm --prefix server test` against a disposable `mongo:8.0` `rs0` replica set.
- **CD (GitHub Actions):** [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) is `workflow_dispatch` only, gated by GitHub Environments (`staging` and `production` with required reviewers) and `confirm_production == 'DEPLOY_PRODUCTION'`, followed by `/api/v1/health/ready` smoke checks.
  - **Before production use:** Pin third-party actions (`actions/checkout`, `actions/setup-node`, `actions/upload-artifact`) to verified full commit SHAs.

## 9. Deployment Profiles (Cost & Scalability Review)

| Aspect | Profile A — Portfolio / Demo | Profile B — Commercial Production |
| --- | --- | --- |
| **Frontend** | Vercel Hobby (existing demo project) | Vercel Pro (or custom domain SSL + SLA) |
| **API + Jobs** | Local dev OR low-cost container (accept cold starts/sleep; **keep billing/auto-renewal/dispatch off**) | Always-on container (Render Starter+ or equivalent; non-sleeping for durable jobs) |
| **Database** | Local `mongod` rs0 OR Atlas M0 (synthetic data only) | Atlas M10+ (managed backups, PITR, IP allowlist/PrivateLink) |
| **Payments** | Off or Razorpay **Test Mode** only | Razorpay Live Mode **only** after merchant KYC & Test Mode checklist pass |
| **Media & Email** | Local preview emails (`server/.mail`), no live media uploads | Cloudinary (public media only) + authenticated SMTP (SPF/DKIM/DMARC) |
| **Realtime / Rate Limits** | Polling fallback (`DELIVERY_TRACKING_ENABLED=false`), single-instance in-memory rate limit | Shared Redis/edge rate limiting before scaling beyond 1 API instance |
| **Data** | Synthetic demo records only; **no real customer orders** | Real owner-verified catalogue, stock, PIN codes, GST rules & policies |

## 10. Exact Owner Steps Required to Launch
1. Confirm domain ownership and point `www.` (Vercel) and `api.` (Render) under the same root domain (or configure reverse proxy forwarding cookies + raw webhook bytes).
2. Provision Atlas **staging** and **production** clusters with least-privilege users, IP restrictions, and backups enabled.
3. Configure secrets in Render Dashboard (`staging` and `production` separately) and deploy hooks + required reviewers in GitHub Environments (`staging`, `production`).
4. Run `npm --prefix server run db:indexes` and `npm --prefix server run admin:bootstrap` against staging first, verify every workflow (see [release-checklist.md](release-checklist.md)), and complete the [Razorpay Test Mode checklist](51-PAYMENT-OPERATIONS.md#test-checklist-with-a-real-test-account).
5. Approve commercial configuration (catalogue, pricing, stock, serviceable PIN codes, GST tax mode/rates, policies, contact info in `src/lib/site.js`) before enabling `ORDER_COD_ENABLED=true` or live payments.
