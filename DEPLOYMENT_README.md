# FOODBOX — Cloud Staging & Deployment Guide

> **Working branch:** `fullstack-phases-01-18` (do **not** merge into `main` until all staging smoke tests pass).
> **Verified status as of 2027-01-02:**
> - Backend readiness `GET https://foodbox-api-34xq.onrender.com/api/v1/health/ready` → **`200 OK` (`"status": "ready"`, `"database": "connected"`)**.
> - Frontend preview (`https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app`) builds cleanly; `/api/:path*` proxy rewrite added locally in `vercel.json` (redeploy preview after pushing).
> - Production frontend (`https://foodbox-two.vercel.app`) still serves the older frontend-only demo.
> - Brevo SMTP delivery, Atlas `foodbox_staging` initialization, and hosted end-to-end flows are **not yet verified**.

---

## 1. Changes Implemented

| File | Purpose |
| --- | --- |
| `vercel.json` | Added `/api/:path*` → `https://foodbox-api-34xq.onrender.com/api/:path*` rewrite **before** the SPA fallback `/((?!api/).*)`, plus `Cache-Control: no-store` header on `/api/(.*)`. Preserved all existing security headers and CSP. |
| `src/lib/api-client.js` | Raised default request timeout to `45s` for Render Free cold starts, added **at most 1 automatic retry** strictly for idempotent `GET`/`HEAD` requests returning `502`/`503`/`504`, improved timeout copy, and guaranteed non-idempotent mutations (`POST`/`PUT`/`PATCH`/`DELETE`) never auto-retry. |
| `server/src/services/auth-mail.js` | Explicitly enforced `tls: { minVersion: "TLSv1.2", rejectUnauthorized: true }`, kept `requireTLS: !secure && (production || Boolean(user))`, increased Brevo-friendly timeouts (`10s` connect/greeting, `15s` socket), and logged safe numeric `responseCode` without secrets or email content. |
| `server/scripts/check-smtp.js` & `server/package.json` | Added `npm --prefix server run smtp:check` to test STARTTLS handshake/auth and optionally send **one** test email (`--to <email> --send`) without touching MongoDB or printing secrets. |
| `server/Dockerfile` | Set `NODE_OPTIONS=--max-old-space-size=384` so V8 stays comfortably inside Render Free's `512 MB` RAM limit alongside native Argon2id/sharp/Mongoose buffers. |
| `render.yaml` | Documented Render Free staging limits (`512 MB`, sleeps when idle, no SSH/pre-deploy/one-off jobs), set `TRUST_PROXY_HOPS="2"` (Vercel → Render), and `SMTP_PORT="2525"`. |
| `tests/unit/api-client.test.js` | Added test confirming `GET` retries once on `503` while `POST` never auto-retries and `422` never retries. |
| `server/test/security-regression.test.js` | Added assertions confirming `vercel.json` proxy rewrite precedes the SPA fallback and sets `Cache-Control: no-store` on `/api/(.*)`. |

**Hardcoded `localhost` audit:** Confirmed `0` hardcoded `localhost` / `127.0.0.1` / `:4000` API URLs in `src/` and `dist/assets/*.js`. Local Vite development continues proxying `/api` via `vite.config.js` (`FOODBOX_API_TARGET`).

---

## 2. Final Deployment Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS same-origin /api/v1/*| V[Vercel Preview / Frontend]
  V -->|Proxy rewrite /api/:path*| R[Render Free Web Service: Docker API]
  B -->|SPA HTML/JS/CSS| V
  R -->|TLS + transactions| A[(MongoDB Atlas Free: foodbox_staging)]
  R -->|STARTTLS port 2525| S[Brevo SMTP Relay]
```

- **Why same-origin Vercel proxy?** Cookies (`__Host-foodbox-at`, `__Host-foodbox-rt`, `__Host-foodbox-csrf`) remain first-party `HttpOnly; Secure; SameSite=Lax; Path=/` with no `Domain` attribute and no weakened CSRF/CORS settings.
- **Origin validation:** Because the browser sends `Origin: https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app` through the proxy, Render's `APP_ORIGIN` and `CORS_ORIGINS` **must** match the Vercel origin.
- **Proxy hop count:** Requests flow `Browser → Vercel → Render → Express` (2 trusted proxy hops), so set `TRUST_PROXY_HOPS=2` on Render when all traffic comes through Vercel. Confirm in staging logs that rate limits isolate clients properly rather than bucketing everyone under one edge IP.

---

## 3. Render Settings (`foodbox-api-34xq`)

- **Runtime:** Docker (`./server/Dockerfile`, context `./server`)
- **Plan:** Free (staging/demo only — `512 MB` RAM, sleeps after idle, ephemeral disk, no SSH/pre-deploy/one-off jobs)
- **Health check path:** `/api/v1/health/ready`
- **Auto-deploy:** Off (or tied strictly to `fullstack-phases-01-18` while staging)
- **Known limitation:** In-process background jobs pause whenever Render Free sleeps; **do not** enable real payments, recurring billing, or real customer orders on Free tier.

---

## 4. Vercel Settings

- **Branch (staging preview):** `fullstack-phases-01-18`
- **Production branch:** Keep pointing to `main` (do **not** merge until staging checks pass)
- **Build command:** `npm run build`
- **Output directory:** `dist`
- **Environment Variable:** `VITE_API_BASE_URL=/api/v1` (public only — **never** put any secret in `VITE_*`)
- **Important:** After pushing `vercel.json`, verify in Vercel Preview that `GET https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app/api/v1/health/ready` returns JSON `{"success":true,"data":{"status":"ready","database":"connected"}}` (not `index.html`).

---

## 5. Required Environment Variables (Render Dashboard)

Enter secrets **only** in the Render Dashboard. Never commit them to Git or copy them into Vercel.

| Variable | Staging Value / Format | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables `__Host-` `Secure` cookies, HSTS, hides Swagger UI |
| `HOST` | `0.0.0.0` | Required for container binding |
| `PORT` | `4000` (or Render-provided) | Match Render port |
| `TRUST_PROXY_HOPS` | `2` | Vercel → Render (verify if accessing Render directly: `1`) |
| `MONGODB_URI` | `<Atlas SRV URI secret>` | Least-privilege DB user on `foodbox_staging` |
| `MONGODB_DB_NAME` | `foodbox_staging` | Explicitly separated from production |
| `AUTH_SECRET` | `<32-byte base64url secret>` | `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` |
| `APP_ORIGIN` | `https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app` | Exact origin, no trailing slash (email links use this) |
| `CORS_ORIGINS` | `https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app` | Comma-separated exact HTTPS origins |
| `AUTH_EMAIL_MODE` | `smtp` | Required in `production` |
| `SMTP_HOST` | `smtp-relay.brevo.com` | Brevo relay |
| `SMTP_PORT` | `2525` | Avoids outbound port 587/465 blocks |
| `SMTP_SECURE` | `false` | Uses STARTTLS (`requireTLS` + TLS 1.2+ + cert validation) |
| `SMTP_USER` | `<Brevo SMTP login secret>` | From Brevo SMTP & API settings |
| `SMTP_PASSWORD` | `<Brevo SMTP key secret>` | Never commit or log |
| `MAIL_FROM` | `<verified sender email>` | Must be verified inside Brevo |
| `DELIVERY_TIMEZONE` | `Asia/Kolkata` | Fixed business calendar |
| `CHECKOUT_TAX_MODE` | `inclusive` (staging demo only) | Owner must confirm real tax mode/rates with an accountant before production |
| `ORDER_COD_ENABLED` | `true` (controlled demo only) or `false` | Keep `PAYMENTS_ONLINE_ENABLED=false` |
| All other feature flags | `false` | Keep `PAYMENTS_ONLINE_ENABLED`, `SUBSCRIPTIONS_*`, `ACCOUNT_DATA_EXPORT_ENABLED`, `ACCOUNT_CLOSURE_ENABLED`, `DELIVERY_TRACKING_ENABLED`, `DELIVERY_AGENT_COD_ENABLED`, `DELIVERY_PROOF_CODE_ENABLED`, `ADMIN_REPORTS_ENABLED`, `NOTIFICATIONS_*`, `SUPPORT_ATTACHMENTS_ENABLED` set to `false` |

---

## 6. Database Initialization Commands (`foodbox_staging` Only)

Because Render Free has **no SSH, pre-deploy command, or one-off jobs**, run these commands from your local PowerShell against Atlas `foodbox_staging` (only **after** confirming your Atlas Network Access temporarily allows your IP and verifying `MONGODB_DB_NAME` is **`foodbox_staging`** — never a `prod` or `live` database).

> **Safety check:** Do **not** overwrite `server/.env`. Set temporary variables only in your current PowerShell session:

```powershell
cd c:\Users\sumit\Downloads\foodbox_fixed

# Prompt securely so secrets never land in command history
$env:NODE_ENV = "development"   # Required so seed scripts pass the production guard
$env:MONGODB_DB_NAME = "foodbox_staging"
$env:MONGODB_URI = Read-Host "Paste Atlas MONGODB_URI (staging user)" -AsSecureString | ForEach-Object { [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($_)) }

# Verify you are targeting foodbox_staging (NEVER prod/live!)
Write-Host "Target DB: $env:MONGODB_DB_NAME"

# 1. Create all 81 collection indexes (idempotent, non-destructive)
npm --prefix server run db:indexes
```

When finished, clear the temporary variable from your PowerShell session:
```powershell
Remove-Item Env:MONGODB_URI, Env:MONGODB_DB_NAME, Env:NODE_ENV -ErrorAction SilentlyContinue
```

---

## 7. Admin Account Creation Steps

With `$env:MONGODB_URI` and `$env:MONGODB_DB_NAME="foodbox_staging"` set in your PowerShell session (and `AUTH_SECRET` present in `server/.env` or session):

```powershell
npm --prefix server run admin:bootstrap
```

The interactive CLI:
- Requires a TTY (never reads passwords from env/files).
- Displays the target environment, database name, and host, and asks you to **type `foodbox_staging`** to confirm.
- Reads the password silently (`8+` characters, hashed with Argon2id; avoid weak/name-based patterns).
- Never creates hardcoded default credentials.

---

## 8. Demo Catalogue, Stock & Delivery Initialization Steps

All three seed scripts call `assertSeedAllowed(config)` (blocking `NODE_ENV=production` and any DB name matching `/prod|live/i`). Always run `--dry-run` first!

```powershell
# 1. Demo categories, ingredients, add-ons, recipes, and meal kits
npm --prefix server run seed -- --dry-run --publish-demo
npm --prefix server run seed -- --publish-demo

# 2. Sample ingredient stock batches (explicitly labelled sample data)
npm --prefix server run seed:inventory -- --dry-run
npm --prefix server run seed:inventory

# 3. Sample delivery area and slots (explicitly labelled test area)
npm --prefix server run seed:delivery -- --dry-run
npm --prefix server run seed:delivery

# 4. Verify stock ledger consistency (read-only)
npm --prefix server run inventory:check
```

*(Note: demo extras without ingredient lists remain honestly "not confirmed"; demo nutrition/allergen facts stay unknown until reviewed in Admin.)*

---

## 9. SMTP Verification Steps (Brevo Port 2525)

1. Confirm your `MAIL_FROM` sender address/domain is **verified** in the Brevo dashboard.
2. Test handshake & STARTTLS locally (zero DB writes, zero secret output):
   ```powershell
   $env:AUTH_EMAIL_MODE = "smtp"
   $env:SMTP_HOST = "smtp-relay.brevo.com"
   $env:SMTP_PORT = "2525"
   $env:SMTP_SECURE = "false"
   $env:SMTP_USER = "<your Brevo login>"
   $env:MAIL_FROM = "<your verified sender>"
   $env:SMTP_PASSWORD = Read-Host "Paste Brevo SMTP key" -AsSecureString | ForEach-Object { [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($_)) }

   # Handshake + auth check only:
   npm --prefix server run smtp:check

   # Send ONE test message to your own inbox:
   npm --prefix server run smtp:check -- --to you@example.com --send

   Remove-Item Env:SMTP_PASSWORD -ErrorAction SilentlyContinue
   ```
3. After deploying Render env vars, test **Register** (verification email) and **Forgot password** (reset email) from the Vercel Preview URL and check that links open `https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app/...#token=...`.
4. **If SMTP fails on Render Free:**
   - Check Render logs for `code` / `responseCode` (`535` = bad SMTP key/login, `550` = unverified sender, `ETIMEDOUT`/`ECONNREFUSED` = outbound port block).
   - **Fallback if port 2525 is blocked or unreliable:** Add an HTTPS API adapter for Brevo (`POST https://api.brevo.com/v3/smtp/email` over port `443` using a server-only `BREVO_API_KEY` secret) inside `server/src/services/auth-mail.js`. Do **not** disable email verification.

---

## 10. Testing Results (Verified Locally)

| Check | Command | Result |
| --- | --- | --- |
| ESLint (modified cloud integration files) | `npx eslint src/lib/api-client.js tests/unit/api-client.test.js server/src/services/auth-mail.js server/scripts/check-smtp.js server/test/security-regression.test.js` | **PASS** — exit `0`, `0` errors, `0` warnings |
| Frontend unit tests | `npm test` | **PASS** — `79/79` passed, `0` failed (incl. retry & non-retry mutation test) |
| Server targeted tests | `node --test server/test/security-regression.test.js server/test/auth-mail.test.js server/test/foundation.test.js server/test/passwords.test.js` | **PASS** — `34/34` passed, `0` failed |
| Production frontend build | `npm run build` | **PASS** — `vite v7.3.8`, `2378` modules; `index-BBlLvmSo.js` `601.00 kB` (`190.19 kB` gzip) |
| Bundle secret & localhost scan | `Select-String dist\assets\*.js ...` | **PASS** — `0` secret matches, `0` `localhost:4000` matches |
| Live backend readiness probe | `GET https://foodbox-api-34xq.onrender.com/api/v1/health/ready` | **PASS** — `200 OK`, `"status": "ready"`, `"database": "connected"` |
| Prior CI status (`a579ba7`) | `fullstack-phases-01-18` | User already pushed commit `a579ba7 Fix checkout expiry CI failures` |
| **Not yet verified** | Vercel Preview `/api/v1/health/ready`, Brevo SMTP live send, Atlas `foodbox_staging` seed/admin, hosted E2E flows, Playwright E2E, full Docker build | **Pending manual dashboard/credential access** |

---

## 11. Manual Steps Remaining

1. Push these local edits to `fullstack-phases-01-18` (never force-push, never merge to `main` yet).
2. Confirm Vercel Preview redeploys with `VITE_API_BASE_URL=/api/v1` and verify `GET https://foodbox-git-fullstack-phases-01-18-sumitkrvs-projects.vercel.app/api/v1/health/ready` returns JSON.
3. Confirm Render env vars match Section 5 (`APP_ORIGIN`, `CORS_ORIGINS`, `TRUST_PROXY_HOPS=2`, Brevo `SMTP_*`, `CHECKOUT_TAX_MODE`, feature flags `false`).
4. Temporarily allow your PC IP in Atlas Network Access, run Sections 6–8 against `foodbox_staging`, then tighten Atlas Network Access back down.
5. Run `smtp:check` (Section 9), then verify real registration verification & password reset emails through Vercel Preview.
6. Walk through the end-to-end staging checklist: catalogue/search, product customization, register/login/refresh/logout, customer dashboard, admin dashboard, cart/wishlist, inventory, delivery areas/slots, controlled COD demo checkout, order history, and mobile (`390px`), tablet (`768px`), and desktop (`1366px`) layouts.

---

## 12. Troubleshooting Guide

| Symptom | Likely Cause & Fix |
| --- | --- |
| Vercel `/api/v1/...` returns HTML (`index.html`) | Old deploy without the updated `vercel.json`, or rewrite ordering changed. Redeploy Preview and check `/api/:path*` is first in `rewrites`. |
| `403 ORIGIN_FORBIDDEN` or `INVALID_CSRF` | `APP_ORIGIN` / `CORS_ORIGINS` on Render does not exactly match the Vercel Preview URL (no trailing slash). |
| Login succeeds, refresh drops session | Browser blocked cookie — confirm requests go to `/api/v1/...` (same-origin Vercel proxy), **not** directly to `onrender.com`, and `NODE_ENV=production` is set. |
| First request feels slow or times out | Render Free instance woke from sleep. `api-client.js` waits `45s` and retries `GET`/`HEAD` once on `502`/`503`/`504`. |
| Render restarts / OOM (`512 MB`) | Confirm latest `server/Dockerfile` (`NODE_OPTIONS=--max-old-space-size=384`) deployed; keep `MONGODB_MAX_POOL_SIZE` moderate (`5`–`10`). |
| Email fails with `535` | Wrong Brevo SMTP login/key (use Brevo **SMTP key**, not account password). |
| Email fails with `550` | `MAIL_FROM` sender address/domain is not verified in Brevo. |
| Email fails with `ETIMEDOUT` / `ECONNREFUSED` | Port `2525` blocked; switch to HTTPS Brevo API fallback (`443`). |
| `Seeding is disabled` | Ensure `NODE_ENV=development` in your local PowerShell session and DB name is `foodbox_staging` (no `prod`/`live`). |

---

## 13. Production Promotion Checklist (Do Not Execute Yet)

- [ ] All staging end-to-end flows (catalogue, auth, SMTP, cart, wishlist, admin, inventory, delivery, demo checkout, orders, responsive views) verified on Vercel Preview.
- [ ] Upgrade backend to an always-on plan (e.g. Render Starter+) for durable jobs, payment reconciliation, and no sleep.
- [ ] Provision separate `foodbox_prod` MongoDB Atlas M10+ cluster with managed backups, least-privilege user, restricted IP access, and completed restore drill.
- [ ] Configure owner-controlled domain (`www.` on Vercel, `api.` or `/api/*` proxy) and separate production `AUTH_SECRET`, `APP_ORIGIN`, `CORS_ORIGINS`, SMTP domain auth (SPF/DKIM/DMARC).
- [ ] Replace demo records with real catalogue, prices, stock, expiry dates, allergen reviews, PIN codes, GST tax rules, contact info (`src/lib/site.js`), and reviewed legal policies.
- [ ] Complete Razorpay Test Mode checklist ([docs/51-PAYMENT-OPERATIONS.md](docs/51-PAYMENT-OPERATIONS.md)) before enabling live payments.
- [ ] Explicit owner sign-off before merging `fullstack-phases-01-18` into `main`.

---

## 14. Rollback Procedure

1. **Frontend rollback (Vercel):** Promote the previous known-good deployment in **Vercel → Deployments → Instant Rollback** (restores the previous frontend without affecting `foodbox_staging`).
2. **Backend rollback (Render):** Re-deploy the previous known-good Docker build/commit in **Render → Events → Rollback**.
3. **Database safety:** Never restore an older Atlas snapshot as part of a routine app rollback; use additive/forward-fix changes so valid staging/production records are never lost.
4. **Incident shutoff:** Set `ORDER_COD_ENABLED=false` (and keep `PAYMENTS_ONLINE_ENABLED=false`, `SUBSCRIPTIONS_ENABLED=false`) in Render to pause new order intake while keeping `/api/v1/health/ready` and existing records intact.
