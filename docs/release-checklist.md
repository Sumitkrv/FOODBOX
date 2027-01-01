# FOODBOX — Phase 18 Production Release Checklist

Status legend:
- `[x]` Completed and verified in this repository
- `[ ]` Pending external account access, live infra, or explicit owner approval (**release blocker for commercial production**)

## Technical & Security Readiness
- [x] Phase 17 Critical/High local findings resolved (`SEC-17-01`–`SEC-17-08` fixed and covered by `server/test/security-regression.test.js`).
- [x] Dependency audits clean (`0` vulnerabilities in root and `0` in `server/`).
- [x] Production frontend build succeeds (`npm run build`).
- [x] Frontend unit tests pass (`npm test`).
- [x] No secrets tracked in Git or leaked in `dist/assets/*.js`.
- [x] Risky/optional modules default to `false` (`PAYMENTS_ONLINE_ENABLED`, `SUBSCRIPTIONS_*`, `ACCOUNT_DATA_EXPORT_ENABLED`, `ACCOUNT_CLOSURE_ENABLED`, `DELIVERY_TRACKING_ENABLED`, `DELIVERY_AGENT_COD_ENABLED`, `DELIVERY_PROOF_CODE_ENABLED`, `ADMIN_REPORTS_ENABLED`, `NOTIFICATIONS_*`, `SUPPORT_ATTACHMENTS_ENABLED`).
- [x] Backend container (`server/Dockerfile`), local Compose (`docker-compose.yml`), Render blueprint (`render.yaml`), and GitHub Actions (`ci.yml`, `deploy.yml`) added.
- [ ] Local replica-set integration suite verified (running in Phase 18 — see `docs/phase-18-verification.md`).
- [ ] Playwright E2E suite verified (`npm run test:e2e`).
- [ ] Docker image build & container startup verified (blocked: Docker Desktop daemon stopped).
- [ ] Third-party GitHub Actions pinned to full verified commit SHAs.
- [ ] Admin MFA (second factor) implemented or explicitly accepted as deferred risk.
- [ ] Shared Redis/edge rate-limit store configured before scaling beyond 1 API instance.

## Hosting, Domain & Infrastructure (Owner Actions Required)
- [ ] Deployment target ownership confirmed (Vercel + Render or approved alternative + budget).
- [ ] Same-site custom frontend & API subdomains configured over HTTPS (`SameSite=Lax` cookie compatibility).
- [ ] Production secrets set only in Render Dashboard (`MONGODB_URI`, `MONGODB_DB_NAME`, `AUTH_SECRET`, `SMTP_*`, etc.).
- [ ] MongoDB Atlas M10+ production cluster provisioned with TLS, least-privilege DB user, and restricted IP access.
- [ ] Initial `OWNER` admin bootstrapped via interactive `npm --prefix server run admin:bootstrap`.
- [ ] `npm --prefix server run db:indexes` executed against staging and production.
- [ ] Razorpay Test Mode checklist completed (`docs/51-PAYMENT-OPERATIONS.md`).
- [ ] Authenticated SMTP verified with SPF/DKIM/DMARC records.
- [ ] Cloudinary configured separately for staging/production public media (if image uploads enabled).
- [ ] Monitoring, log drain, and alert destinations configured and tested.
- [ ] Managed Atlas backups enabled and one isolated restore drill timed and verified.
- [ ] Staging deployment complete and smoke-tested end-to-end.

## Commercial Business Launch Readiness (Owner Responsibility)
- [ ] Authentic catalogue, recipes, ingredient lists, and allergen reviews entered (demo records replaced).
- [ ] Accurate meal-kit pricing, real stock batches, and expiry dates entered.
- [ ] Real serviceable PIN codes, delivery slots, capacity, and cutoffs configured.
- [ ] Tax mode/rates (`CHECKOUT_TAX_MODE`, `CHECKOUT_ITEM_TAX_BPS`, `CHECKOUT_DELIVERY_TAX_BPS`) confirmed with an accountant.
- [ ] Verified business contact info, legal identity, FSSAI/GST disclosures (as applicable), cancellation/refund policy, and privacy policy reviewed by qualified professionals and populated in `src/lib/site.js`.
- [ ] Explicit owner sign-off to enable `ORDER_COD_ENABLED=true` and/or live Razorpay payments.
- [ ] Explicit owner authorization for production promotion (`DEPLOY_PRODUCTION`).
