# 11. Environment configuration

| File | Used by | Contains secrets |
| --- | --- | --- |
| `server/.env` | API and database scripts | Yes. Git ignores it |
| `.env` | Website build and development proxy | Never |

Copy each file from the `.env.example` next to it. Values set in the shell or by the host take priority over the file.

The API checks every value at startup. If one is wrong, it stops and names the setting without showing its value.

## API settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `HOST`, `PORT` | `127.0.0.1`, `4000` | Address of the API |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, or `error`. Also `trace`, `fatal`, and `silent` |
| `MONGODB_URI`, `MONGODB_DB_NAME` | Empty | Set both to use a database |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | `5000` | Wait per connection attempt |
| `MONGODB_CONNECT_ATTEMPTS` | `3` | Attempts at startup, 1 to 10 |
| `MONGODB_MAX_POOL_SIZE` | `10` | Connections per process |
| `APP_ORIGIN` | Empty | Exact address of the website. Used in emails and allowed for requests |
| `CORS_ORIGINS` | Empty (the example file lists the local website) | Other allowed websites, separated by commas |
| `TRUST_PROXY_HOPS` | `0` | Number of proxies in front of the API |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | `60000`, `300` | Requests allowed per address in each window |
| `AUTH_SECRET` | Empty | 32 random bytes. Turns accounts on together with `APP_ORIGIN` |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access token lifetime, up to 900 |
| `AUTH_REFRESH_TTL_DAYS`, `AUTH_REMEMBER_TTL_DAYS` | `7`, `30` | Session length without and with "Keep me signed in" |
| `ARGON2_MEMORY_KIB`, `ARGON2_PASSES` | `19456`, `2` | Password hashing cost. Lower values are refused |
| `PASSWORD_BREACH_CHECK` | `off` | `on` compares new passwords with known breaches |
| `SECURITY_EVENT_RETENTION_DAYS` | `90` | How long security events are kept |
| `AUTH_EMAIL_MODE` | Empty (the example file uses `preview`) | `preview`, `smtp`, or `off`. See [email setup](18-OAUTH-AND-EMAIL-SETUP.md#account-emails) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Port `587` | Email delivery |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Empty | [Google sign-in](18-OAUTH-AND-EMAIL-SETUP.md#google) |
| `GOOGLE_CALLBACK_URL` | From `APP_ORIGIN` | Optional. Must be `APP_ORIGIN` plus `/api/v1/auth/google/callback` |
| `MEDIA_PROVIDER` | `cloudinary` when a cloud name is set, otherwise `off` | `cloudinary` or `off`. See [image setup](22-MEDIA-UPLOAD-SETUP.md) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Empty | Image uploads. Set all three |
| `MAX_IMAGE_UPLOAD_BYTES` | `5242880` | Largest picture, 100,000 to 10,485,760 bytes |
| `INVENTORY_RESERVATION_TTL_SECONDS` | `900` | How long a temporary hold keeps ingredients, 60 to 86,400 |
| `INVENTORY_SWEEP_INTERVAL_SECONDS` | `60` | How often overdue holds are released and alerts updated, 5 to 3,600 |
| `CHECKOUT_TAX_MODE` | Empty | `inclusive` or `additional`. While empty, checkout answers `CHECKOUT_NOT_CONFIGURED`. See [tax](40-DELIVERY-SERVICEABILITY.md#tax) |
| `CHECKOUT_ITEM_TAX_BPS`, `CHECKOUT_DELIVERY_TAX_BPS` | Empty | Tax in basis points, `500` is 5%. Required with `additional` |
| `CHECKOUT_HOLD_TTL_SECONDS` | `900` | How long a prepared checkout holds stock, a place, and a coupon, 60 to 3,600 |
| `DELIVERY_BOOKING_HORIZON_DAYS` | `7` | How many days after today can be booked, 1 to 60 |
| `DELIVERY_TIMEZONE` | `Asia/Kolkata` | The delivery calendar. No other value is accepted |
| `ORDER_COD_ENABLED` | `false` | `true` offers cash on delivery. A delivery area can still leave it out. While no way to pay is on, checkout answers `PAYMENT_METHOD_UNAVAILABLE` |
| `PAYMENTS_ONLINE_ENABLED` | `false` | `true` offers online payment through Razorpay. The three values below are then required, or the API does not start |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Empty | API keys, set both or neither. Outside production only `rzp_test_` keys are accepted. Keys without the switch keep earlier payments reconcilable |
| `RAZORPAY_WEBHOOK_SECRET` | Empty | The secret of the webhook in the Razorpay dashboard. See [setup](51-PAYMENT-OPERATIONS.md) |
| `PAYMENT_RECONCILE_INTERVAL_SECONDS` | `60` | How often due payment and refund checks run, 10 to 3,600 |
| `ORDER_CANCEL_CUTOFF_MINUTES` | `0` | Ends customer cancellation this long before the delivery window, 0 to 10,080. See [cancellation](48-CANCELLATION-AND-REORDER.md) |

### What is needed for each feature

| Feature | Settings |
| --- | --- |
| API and health check | None |
| Browse products | `MONGODB_*` |
| Cart, accounts, admin | `MONGODB_*`, `AUTH_SECRET`, `APP_ORIGIN` |
| Checkout and orders | Also `CHECKOUT_TAX_MODE`, at least one way to pay, and a delivery area with windows set up in Admin |
| Cash on delivery | `ORDER_COD_ENABLED=true` |
| Online payment | `PAYMENTS_ONLINE_ENABLED=true` and the three `RAZORPAY_*` values |
| Registration and password reset | Also `AUTH_EMAIL_MODE=preview`, or `SMTP_HOST` and `MAIL_FROM` |
| Google sign-in | Also `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Image uploads | Also `CLOUDINARY_*` |

Razorpay is not used yet and needs no settings.

### Production

With `npm run start:server`, the API starts only if the database, account secret, website address, and email settings are present, and every allowed website uses HTTPS. There are no fallback credentials. The API reference is off.

## Test settings

Set these only in the shell that runs the tests, never in `server/.env`.

| Setting | Meaning |
| --- | --- |
| `FOODBOX_TEST_MONGODB_URI` | A disposable replica set. See the [testing guide](13-TESTING-GUIDE.md#database-tests) |
| `FOODBOX_TEST_STANDALONE_MONGODB_URI` | Optional: a disposable server that is **not** a replica set, for the test that stock changes are refused there |

## Website settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | Where the browser finds the API |
| `FOODBOX_API_TARGET` | `http://127.0.0.1:4000` | Where the local proxy sends `/api`. Not included in the website |

Everything that starts with `VITE_` is public. Keep the default `/api/v1` where possible: sign-in cookies and the content security policy in `vercel.json` expect the website and API to share one address.

## Names in the Phase 2 brief

| Brief | This project | Reason |
| --- | --- | --- |
| `CLIENT_ORIGIN` | `APP_ORIGIN`, `CORS_ORIGINS` | Emails need one main address, and requests may allow several |
| `API_VERSION` | Fixed as `v1` | A new version needs new code, not a setting |
| `PORT=5000` | `4000` | Already used by the proxy and tests |
| 100 requests per 15 minutes | 300 per minute | One page view makes several requests, and search answers while the visitor types |

## Phase 11: Subscriptions

| Variable | Default | Notes |
| --- | --- | --- |
| `SUBSCRIPTIONS_ENABLED` | `false` | Enables `MANUAL_RENEWAL` subscriptions when `CHECKOUT_TAX_MODE` is set |
| `SUBSCRIPTIONS_AUTO_BILLING_ENABLED` | `false` | Enables optional Razorpay `AUTO_RENEWAL`; requires `SUBSCRIPTIONS_ENABLED=true`, all `RAZORPAY_*` keys, and `DELIVERY_BOOKING_HORIZON_DAYS >= 5` |
| `SUBSCRIPTION_JOB_INTERVAL_SECONDS` | `60` | Scheduler polling interval (10–3600 seconds) |
| `SUBSCRIPTION_LOOKAHEAD_DAYS` | `28` | Cycle planning horizon (7–90 days); creates cycle rows without reserving stock |

See [54-SUBSCRIPTION-OPERATIONS.md](54-SUBSCRIPTION-OPERATIONS.md) for setup and Razorpay Test Mode requirements.

## Phase 12: Customer Account Portal

| Variable | Default | Notes |
| --- | --- | --- |
| `ACCOUNT_REAUTH_TTL_SECONDS` | `300` | Lifetime of a recent password confirmation proof (60–900 seconds) |
| `ACCOUNT_DATA_EXPORT_ENABLED` | `false` | Enables owner-scoped allowlisted JSON data exports |
| `ACCOUNT_EXPORT_TTL_MINUTES` | `60` | Minutes before generated data exports expire and are purged (10–1440) |
| `ACCOUNT_CLOSURE_ENABLED` | `false` | Enables dependency-checked, reviewable account closure requests |

See [55-ACCOUNT-PORTAL.md](55-ACCOUNT-PORTAL.md) for security and privacy controls.

## Phase 13: Delivery Dispatch, Tracking, Proof Codes & Cash Custody

| Variable | Default | Notes |
| --- | --- | --- |
| `DELIVERY_TRACKING_ENABLED` | `false` | Enables explicit consent-based browser GPS sharing and ingestion |
| `DELIVERY_TRACKING_MIN_INTERVAL_SECONDS` | `10` | Minimum interval between accepted GPS samples (2–120s) |
| `DELIVERY_TRACKING_STALE_SECONDS` | `60` | Threshold before a location sample is treated as stale (15–600s) |
| `DELIVERY_LOCATION_RETENTION_MINUTES` | `60` | TTL retention for `TrackingSession` and `LatestDeliveryLocation` (5–1440 min) |
| `DELIVERY_AGENT_COD_ENABLED` | `false` | Allows assigned agents to record exact single-use COD collections |
| `DELIVERY_PROOF_CODE_ENABLED` | `false` | Enables short-lived 6-digit HMAC delivery verification codes |
| `DELIVERY_PROOF_SECRET` | empty | Required when `DELIVERY_PROOF_CODE_ENABLED=true` (min 32 characters) |
| `MAP_PROVIDER` | `disabled` | `disabled` or `osm-tiles` |
| `ROUTING_PROVIDER` | `disabled` | Kept `disabled` until an approved routing provider is configured |

See [56-DELIVERY-DISPATCH-AND-TRACKING.md](56-DELIVERY-DISPATCH-AND-TRACKING.md).

## Phase 14: Admin Control Panel & Reports

| Variable | Default | Purpose |
| --- | --- | --- |
| `ADMIN_REPORTS_ENABLED` | `false` | Enables private CSV report exports with formula-injection neutralization |
| `ADMIN_ANALYTICS_MAX_RANGE_DAYS` | `366` | Maximum date window (days) for analytics and report queries (`1–730`) |
| `ADMIN_REPORT_MAX_ROWS` | `10000` | Row cap per generated CSV export (`100–50000`) |
| `ADMIN_REPORT_TTL_MINUTES` | `60` | Expiration window (minutes) before report artifacts are purged (`5–1440`) |

See [57-ADMIN-CONTROL-PANEL.md](57-ADMIN-CONTROL-PANEL.md).

## Phase 15: Reviews, Notifications, Support & Help Center

| Variable | Default | Purpose |
| --- | --- | --- |
| `REVIEWS_ENABLED` | `true` | Enables verified-purchase review submissions |
| `NOTIFICATIONS_EMAIL_ENABLED` | `false` | Queues transactional notification email attempts |
| `NOTIFICATIONS_PUSH_ENABLED` | `false` | Enables optional HTTPS Web Push registration |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | empty | Required when `NOTIFICATIONS_PUSH_ENABLED=true` |
| `NOTIFICATION_JOB_INTERVAL_SECONDS` | `60` | Interval for notification worker runs (`10–3600`) |
| `SUPPORT_ATTACHMENTS_ENABLED` | `false` | Enables private WebP support ticket evidence attachments |
| `SUPPORT_ATTACHMENT_MAX_BYTES` | `5242880` | Maximum support attachment upload size in bytes |

See [58-REVIEWS-NOTIFICATIONS-SUPPORT.md](58-REVIEWS-NOTIFICATIONS-SUPPORT.md).
