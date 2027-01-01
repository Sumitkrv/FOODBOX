# FOODBOX engineering instructions

FOODBOX is an Indian meal-kit store. The frontend is React 19, Vite 7, JavaScript, Tailwind CSS 4, and Framer Motion at the repository root. The API is Express 5, Mongoose 9, and Zod 4 in `server/`.

Read [docs/03-SYSTEM-ARCHITECTURE.md](docs/03-SYSTEM-ARCHITECTURE.md) before a structural change, and [docs/07-IMPLEMENTATION-ROADMAP.md](docs/07-IMPLEMENTATION-ROADMAP.md) for phase scope. Track defects in [docs/06-ISSUE-REGISTER.md](docs/06-ISSUE-REGISTER.md).

## Working rules

- Read the existing code before changing it. Preserve working features, routes, animations, and brand assets.
- Follow the agreed architecture: one modular monolith, versioned under `/api/v1`. Do not add services or infrastructure without a recorded reason.
- Work on one roadmap phase at a time. Do not start the next phase without the user's request.
- Keep changes backwards compatible where practical. Orders and their snapshots are immutable.
- Do not delete user data or unrelated uncommitted changes.
- Do not commit, push, deploy, or enable paid services without the user's authorization.

## Honesty

- Build real functionality. If a data source does not exist, show an unavailable state such as `ReportUnavailable`. Never show sample data as real.
- Never fake payment confirmation, delivery status, GPS, or live telemetry.
- Do not add customer counts, ratings, testimonials, certifications, or delivery promises without evidence from the business.
- Business contact details live in `src/lib/site.js`. Leave a value empty until the business confirms it.
- Record blockers and skipped checks. Do not claim a test passed unless you ran it.

## Security

- Never trust client-side prices, totals, roles, or ownership. The API recalculates and rechecks them.
- Roles and account rules are in [docs/16-AUTHORIZATION-AND-RBAC.md](docs/16-AUTHORIZATION-AND-RBAC.md). Never match a Google account by email, and never create staff accounts automatically.
- Record account events with `req.securityEvent`. Never include an email address, token, or raw IP address.
- Every `/admin` route needs server-side role authorization. Hiding a page in the frontend is not authorization.
- Scope customer reads and writes to the signed-in user in the database query.
- Keep tokens in HttpOnly cookies. Never put tokens or personal data in `localStorage`.
- Every state-changing request needs the CSRF check. Critical operations need an idempotency key.
- Keep secrets in `server/.env` or the host's secret store. Nothing secret may use a `VITE_` prefix.
- Do not log request bodies, cookies, tokens, or connection strings.

## Conventions

- Money is an integer in paise, named `…Minor`. Format it with `priceText`.
- Add every route to `server/src/docs/operations.js`, its reply to `responses.js`, and new error codes to `errors.js`. Tests compare them with the code.
- Call the API from the frontend through `src/lib/api-client.js` or `src/lib/auth-client.js`, never with a separate `fetch`.
- Validate every request with a strict Zod schema in `server/src/validators/`. Put business rules in `server/src/services/`.
- Use `commerceTransaction` when one action changes stock, slots, orders, or payments.
- Send the record `version` with edits and return `409` when it is stale.
- Catalogue facts have one source: food facts in the recipe, prices of extras in the add-on. Never copy them into a product by hand. Call `refreshFacts` in the same transaction when a change affects search.
- Stock exists only in ingredient batches. Change it only with `moveStock` in `server/src/services/stock-ledger.js`, inside `stockTransaction`. Never add a stock count to a product, ingredient, or cart.
- Stock quantities are integers in thousandths of the base unit, named `…Milli`. Never do floating-point arithmetic on them.
- Reserve, commit, consume, and release only through `server/src/services/reservations.js`. Calculate needs on the server from recipes and add-ons.
- Never guess an expiry date, cost, or ingredient amount. Public replies never contain batches, quantities on hand, suppliers, or costs.
- Stock movements are permanent. Correct a mistake with another movement.
- Archive catalogue records. Never delete them. Record each change with `recordAudit`.
- Keep the vocabulary (diets, allergens, limits) in `server/src/utils/catalog-fields.js`, and stock states in `stock-fields.js`. A unit test compares it with the frontend labels.
- Unknown food facts stay unknown. Show "not listed" or "not confirmed", never zero or "free from".
- Add admin pages to `src/pages/admin/AdminRoutes.jsx`, which loads separately, and customer pages to `src/App.jsx`.
- Menu filters live in the page address through `src/lib/catalogue-filters.js`.
- `CartContext.jsx` is the only owner of cart state. Never keep a second copy in a page. A guest's cart is `localStorage` choices without personal data, and a customer's cart is never written there.
- Measure and price cart lines only with `measureLines` in `server/src/services/cart-lines.js`. A line that changed waits for the customer. Never replace, cut, or remove it automatically.
- Send the cart `version` with each change, and an `Idempotency-Key` when adding or merging.
- Coupon rules live only in `coupon-rules.js`. Use and release a coupon only through `coupons.js`, inside the transaction of a checkout or an order. Carts and previews never use a coupon or reserve stock.
- Give one answer for every unusable coupon code. Never list codes publicly.
- Keep the vocabulary of carts and coupons in `server/src/utils/cart-fields.js`. A unit test compares it with `src/lib/cart-labels.js`.
- Change the places of a delivery slot only through `slot-holds.js`. Never change `heldCapacity` or `committedCapacity` elsewhere.
- A checkout session holds ingredients, one slot place, and one coupon use together. Create and end them only through `checkout.js` and `checkout-holds.js`, in one transaction.
- A change that makes an open checkout wrong must end it: cart and address changes in their own transaction, admin changes after consent (`CHECKOUTS_ACTIVE`).
- The server's clock and the calendar of `Asia/Kolkata` decide dates and cutoffs. Delivery areas, fees, and tax rates come only from the business. There is no default tax setting.
- Keep the vocabulary of addresses, delivery, and checkout in `server/src/utils/delivery-fields.js`. A unit test compares it with `src/lib/delivery-labels.js`.
- Keep fulfillment status and payment status separate.
- Change an order's status only through `order-records.js` (`moveOrder`), from `order-lifecycle.js` or placement. Allowed changes live in `models/order-status.js`. No route edits order fields.
- Orders never count stock, places, or coupon uses. Change them through their reservation records, in the transaction of the order change.
- Every order change needs the order `version`, records an append-only history event, and, for admin actions and placement, an `Idempotency-Key`. Never update or delete history.
- Ingredients leave stock only through the issue action. Never consume stock as a side effect of a status change.
- Never mark a payment as collected or paid from a fulfillment step. Keep order words in `src/lib/order-labels.js`; a unit test compares them with the API.
- Online money is recorded only through `applyPayment` in `server/src/services/payment-finalization.js`, from a payment that was read from the provider or arrived in a signed webhook. Never set a payment to paid from the browser's word, a signature alone, or an admin edit.
- The gateway is called outside database transactions, and only through `razorpay-provider.js`. Record the intent first, under a lease. After an unknown result, look it up by its reference before sending anything again.
- Change a payment's status only through `moveStatus` in `payment-records.js`, along `paymentTransitions`. Payment events, webhook records, and cash collections are never edited or deleted.
- Set a refund's amount aside on the payment in the same transaction that records it. A refund is done only when the provider says it is processed.
- Money that cannot be used is kept on record and flagged for a person. Never refund it automatically, and never reserve stock again behind the customer's back.
- Documents come from stored snapshots and payment records. A summary is never called a receipt, and neither is a tax invoice. Never invent tax details.
- Never store card numbers, CVV, OTPs, UPI PINs, or raw gateway payloads. Never use a live key in development or tests; tests use `server/test-support/fake-razorpay.js`.
- Keep the vocabulary of payments in `server/src/utils/payment-fields.js`. A unit test compares it with `src/lib/payment-labels.js`.
- Weekly menu entries reference existing `MealKit` records. Publish frozen `MenuVersion` and `BoxPlanVersion` snapshots; never mutate agreed versions on existing carts, subscriptions, or confirmed orders.
- Keep `src/lib/subscription-labels.js` synced with `server/src/utils/subscription-fields.js`. Unfinished box drafts in `localStorage` (`src/lib/box-draft.js`) must never store prices, tokens, or personal data.
- Subscription planning (`SUBSCRIPTION_LOOKAHEAD_DAYS`) creates `SubscriptionCycle` rows only and never reserves stock indefinitely. Ingredients and delivery slots are held only inside bounded `CheckoutSession` windows.
- Automatic recurring billing (`AUTO_RENEWAL`) uses only Razorpay Subscriptions with explicit unchecked consent, verifies `payment_id|subscription_id`, fetches authoritative provider state, and routes charges through `applyPayment`. Never create duplicate gateway orders or silently increase agreed recurring amounts.
- Local pause/cancel on an `AUTO_RENEWAL` subscription stays `PAUSE_REQUESTED` / `CANCEL_REQUESTED` until the gateway confirms it. Cancelling a subscription never auto-cancels confirmed orders or auto-refunds historical payments.
- One scheduled occurrence (`SubscriptionCycle`) produces at most one confirmed order. Subscription checkout must not clear ordinary cart items.
- High-risk customer actions (login email change, personal data export, account closure) require a short-lived server-side `RecentReauth` proof bound to `(user, session, sessionVersion)`.
- Marketing and promotional consent defaults to `false` in `CommunicationConsent`. Unverified phone numbers are never used for sign-in or recovery.
- Data exports (`ACCOUNT_DATA_EXPORT_ENABLED`) and closure requests (`ACCOUNT_CLOSURE_ENABLED`) stay off by default. Closure requests never hard-delete unresolved orders, payments, refunds, or active subscriptions.
- Delivery agent profiles are provisioned by admins only; agents never change their own zones, `accountStatus`, role, or capacity. Each order allows at most one active `DeliveryAssignment` (partial unique index).
- Keep `src/lib/delivery-agent-labels.js` synced with `server/src/utils/delivery-agent-fields.js`. Location sharing is strictly opt-in, stops logically on delivery/failure/reassignment/suspension, and never fabricates ETA or coordinates.
- Delivery verification codes are stored only as HMAC digests with `DELIVERY_PROOF_SECRET` and never exposed to agents or logged. `CashHandover` tracks cash custody only and never duplicates customer payments or revenue.
- Admin routes enforce deny-by-default granular `StaffProfile` permissions via `attachStaffContext` and `requirePermission` in `server/src/middleware/staff-auth.js`. Never allow self-escalation, delegation beyond held permissions, or removing/deactivating the last active `OWNER`.
- Keep `src/lib/admin-labels.js` synced with `server/src/utils/admin-fields.js`. Financial analytics use integer paise and `Asia/Kolkata` boundaries; never report net collections as profit, never count cash handovers as collections, and keep profitability/funnel unavailable without source data.
- Private CSV exports stay off by default (`ADMIN_REPORTS_ENABLED=false`), sanitize spreadsheet formula injection (`csvCell`), revalidate permissions on download, and expire via TTL. Never expose edit/delete endpoints for `AuditEvent`, `CustomerRestriction`, or `BusinessSettingsHistory`, and never accept secrets in `BusinessSettings`.
- Keep `src/lib/engagement-labels.js` synced with `server/src/utils/engagement-fields.js`. Verified reviews require a delivered customer-owned order (unique per `user + order + mealKit`); empty review sets return `average: null`. Never rewrite customer reviews or suppress legitimate negative feedback.
- Notifications deduplicate by `eventKey + user + channel`, mark-all uses a server-side `createdAt <= cutoff`, SMTP acceptance is never labeled confirmed delivery, and `validatePushEndpoint` blocks non-HTTPS and private/SSRF targets. Optional push/email flags stay off by default.
- Internal support notes (`internal: true`) must never leak into customer queries, APIs, notifications, or exports. Support ticket resolution never triggers automatic refunds, cancellations, or stock mutations. Private attachments stay off by default (`SUPPORT_ATTACHMENTS_ENABLED=false`).
- Give every control an accessible name, keep keyboard access, and check 390, 768, and 1366 px widths.

## Checks before finishing

```bash
npm run lint
npm test
npm run build
npm run test:e2e       # needs FOODBOX_TEST_MONGODB_URI
npm run test:server    # integration suites are skipped without FOODBOX_TEST_MONGODB_URI
npm --prefix server run inventory:check   # after changes to stock code, on a development database
```

`FOODBOX_TEST_MONGODB_URI` must point to a disposable MongoDB **replica set**. The browser tests drop the `foodbox_e2e` database on it.

`npm test` names its files because Node 20 does not expand globs there. Add each new file in `tests/unit/` to the script.

## Mandatory Documentation Maintenance

1. Update the root `README.md` after every development phase and every significant feature change. Keep one cumulative README. Do not create one per phase.
2. Keep `README.md` synchronized with the actual source code and package scripts.
3. Update the installation instructions, `.env.example` files, and [docs/11-ENVIRONMENT-CONFIGURATION.md](docs/11-ENVIRONMENT-CONFIGURATION.md) whenever dependencies or environment variables change.
4. Update the API documentation whenever endpoints are added or modified: `server/src/docs/` and [docs/05-API-CONTRACT.md](docs/05-API-CONTRACT.md).
5. Update architecture diagrams whenever the system architecture changes materially.
6. Maintain the development roadmap and the issue register.
7. Clearly separate implemented functionality from planned functionality.
8. Never document unverified functionality as successfully completed.
9. Never expose confidential information in documentation.
10. Include `README.md` changes in the final completion report.
11. Preserve useful documentation from previous development phases.
12. Do not consider a development phase complete until the relevant documentation has been updated.
