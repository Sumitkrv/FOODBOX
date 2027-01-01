# 05. API contract

Base path: `/api/v1`. The Zod schemas in `server/src/validators/` are the source of truth for built endpoints, and the [interactive reference](12-API-DOCUMENTATION.md) is generated from them. Endpoints under [Planned](#planned-endpoints) do not exist yet.

## Conventions

**Success**

```json
{ "success": true, "data": {}, "meta": {}, "requestId": "…" }
```

**Error**

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [] }, "requestId": "…" }
```

- `message` appears on health checks. `meta` appears only on paged lists. `details` appears only on input validation errors.
- **Access:** Public, Customer (any signed-in user), Admin.
- **Ownership:** customer endpoints only find records of the signed-in user. Others return `404`.
- **CSRF:** every `POST`, `PUT`, `PATCH`, and `DELETE` needs `X-CSRF-Token` from `GET /auth/csrf` and an allowed `Origin`.
- **Version:** edits marked *version* must send the current version. A stale one returns `409`.
- **Paging:** *cursor* lists return `meta.nextCursor`. *Page* lists return `meta.page` and `meta.hasMore`. Catalogue lists return `meta.page`, `limit`, `total`, `totalPages`, `hasNext`, and `hasPrevious`.
- **Partial edits:** catalogue edits send only the fields that change. `null` clears an optional field.
- **Operation key:** stock changes need the header `Idempotency-Key` with 16 to 100 letters, digits, `-`, or `_`. A repeat returns the first result.
- Unknown fields are rejected with `422`. IDs are 24 hexadecimal characters. Order numbers are `FBX-` and 32 hexadecimal characters.

### Errors that any endpoint can return

| Status | Codes |
| --- | --- |
| 400, 413, 415 | `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_ENCODING`, `UNSUPPORTED_MEDIA_TYPE` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN`, `ORIGIN_FORBIDDEN`, `INVALID_CSRF` |
| 404 | `NOT_FOUND` |
| 405 | `METHOD_NOT_ALLOWED`, with an `Allow` header |
| 409 | `CONFLICT` |
| 422 | `VALIDATION_ERROR` |
| 429 | `RATE_LIMITED` |
| 500, 503 | `INTERNAL_ERROR`, `DATABASE_UNAVAILABLE`, `AUTH_UNAVAILABLE` |

The tables below list only additional errors.

## Health and catalogue (public)

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `GET /health` | None | `status`: `ok` or `degraded`; `database` | |
| `GET /health/live` | None | Process is running | |
| `GET /health/ready` | None | Database answers | 503 |
| `GET /categories` | None | Active categories in order | |
| `GET /products` | See [filters](#product-filters) | Products; `meta` with page, total, applied sort, and filter counts | |
| `GET /products/suggestions` | Query: `q` 2–80 characters | Up to 5 products and 3 categories. 90 requests per minute | `RATE_LIMITED` |
| `GET /products/collections` | None | Ready-made filters that match at least one product | |
| `GET /products/:slug` | None | Product with sizes, add-ons, recipe, nutrition, allergens, and `revision` | `PRODUCT_NOT_FOUND` |
| `GET /products/:slug/related` | Query: `limit` 1–12 (4) | Similar products, each with a reason | `PRODUCT_NOT_FOUND` |
| `GET /products/:slug/reviews` | Query: `cursor` | Published reviews, cursor | `PRODUCT_NOT_FOUND` |
| `POST /products/:slug/quote` | `variantId`, `quantity` 1–25 (1), `addOns` `[{ addOnId, quantity }]`, `productRevision` | Every amount, ingredient amounts, nutrition, notes. Changes nothing. 120 requests per minute | `PRODUCT_NOT_FOUND`, 409 `PRODUCT_CHANGED`, 422 `INVALID_SELECTION` |
| `POST /products/:slug/availability` | Same body as the quote | `available`, `state` (`AVAILABLE`, `UNAVAILABLE`, `UNKNOWN`), `reason?`, `message?`, `checkedAt`. No quantities. Reserves nothing. 120 requests per minute | Like the quote |
| `GET /plans` | Query: `limit`, `cursor` | Published plans, cursor | |

### Product filters

| Parameter | Values |
| --- | --- |
| `q` | Up to 80 characters |
| `category`, `diet`, `preference`, `excludeAllergen`, `spice`, `difficulty`, `servings` | Can be repeated: `diet=egg&diet=vegetarian` |
| `maxCookingMinutes` | 1–480 |
| `minPriceMinor`, `maxPriceMinor` | Paise |
| `available`, `featured` | `true` or `false` |
| `minRating` | 1–5 |
| `sort` | `relevance` (with `q`), `featured`, `price_asc`, `price_desc`, `cooking_time`, `newest`, `rating` |
| `page`, `limit` | 1–10,000 (1), 1–48 (12) |

Groups are combined with AND, and values inside a group with OR. See [filtering](26-FILTERING-AND-PAGINATION.md) for the exact meaning.

In Phase 4, `/products` replaced `/meal-kits`. The old address had never been released.

## Accounts

The [architecture](15-AUTHENTICATION-ARCHITECTURE.md) explains sessions, and [account security](17-ACCOUNT-SECURITY.md#limits) lists the limits. Every limited route can answer `429 RATE_LIMITED`.

| Method and path | Access | Request | Response | Errors |
| --- | --- | --- | --- | --- |
| `GET /auth/options` | Public | None | Which of email and Google are set up | |
| `GET /auth/csrf` | Public | None | `csrfToken` | |
| `POST /auth/register` | Public | `name`, `email`, `password` (8–128 characters), `phone?` | 202, same message for any email | `WEAK_PASSWORD`, `EMAIL_UNAVAILABLE` |
| `POST /auth/login` | Public | `email`, `password`, `remember?` | `user`, `cartMerge?`, cookies | `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED` |
| `POST /auth/refresh` | Refresh cookie | None | `user`, new cookies | 409 `SESSION_ROTATED`, 401 `SESSION_REVOKED` |
| `POST /auth/logout` | Public | None | Message, cookies cleared | |
| `POST /auth/logout-all` | Signed in | None | Message, all sessions ended | |
| `GET /auth/sessions` | Signed in | None | Own signed-in devices | |
| `DELETE /auth/sessions/:sessionId` | Signed in, own | None | Message | `SESSION_NOT_FOUND` |
| `POST /auth/resend-verification` | Public | `email` | 202, neutral message | `EMAIL_UNAVAILABLE` |
| `POST /auth/verify-email` | Link token | `token`, `password?` | Message | `INVALID_LINK`, 409 `PASSWORD_REQUIRED` in another browser, `WEAK_PASSWORD` |
| `POST /auth/forgot-password` | Public | `email` | 202, neutral message | `EMAIL_UNAVAILABLE` |
| `POST /auth/reset-password` | Link token | `token`, `password` | Message | `INVALID_LINK`, `WEAK_PASSWORD` |
| `POST /auth/change-password` | Signed in | `currentPassword`, `password` | Message, all sessions ended | `INVALID_CREDENTIALS`, `WEAK_PASSWORD` |
| `GET /auth/google` | Public | Query: `next?` | Redirect to Google | `GOOGLE_UNAVAILABLE` |
| `GET /auth/google/callback` | Public | Sent by Google | Redirect to the website | Shown on the sign-in page |
| `POST /auth/google/link` | Customer | None | Address to open | `GOOGLE_UNAVAILABLE`, `GOOGLE_ALREADY_LINKED` |
| `GET /auth/me`, `GET /me` | Signed in | None | `user` | |
| `PATCH /users/me` | Signed in, own | `name?`, `phone?` (`null` removes it) | `user` | |

`role`, `status`, and `email` are rejected wherever a customer sends them.

## Cart

A *selection* is `productId`, `variantId`, `addOns` `[{ addOnId, quantity }]` (up to 25, unique), and `quantity` 1–25. Prices are never accepted as instructions. Guests keep their cart in the browser and use only the preview.

Every reply contains the full cart: `items`, `pricing` (merchandise only), `coupon`, `issues`, `canCheckout`, `checkedAt`, and `version`. Each line has a `state` and its `issues`. See [the states](35-CART-ARCHITECTURE.md#states-of-a-line).

| Method and path | Access | Request | Errors |
| --- | --- | --- | --- |
| `POST /cart/preview` | Public | `items` 1–50: selection, `ref`, `acceptedUnitMinor?`, `acceptedRevision?`; `couponCode?`. Saves nothing. The reply has no `version` | |
| `GET /cart` | Customer | None | |
| `POST /cart/items` | Customer | Selection, `productRevision?`; *operation key* | `PRODUCT_NOT_FOUND`, `PRODUCT_CHANGED`, `INVALID_SELECTION`, `STOCK_UNAVAILABLE`, `STOCK_UNKNOWN`, `QUANTITY_LIMIT`, `CART_LIMIT`, `IDEMPOTENCY_CONFLICT` |
| `PATCH /cart/items/:id` | Customer | *version* and at least one of `quantity`, `variantId`, `addOns`, `accept` `{ unitAmountMinor, revision }`; `productRevision?` | Like above, `CART_CHANGED`, `CART_LINE_NOT_FOUND`, `CART_LINE_CHANGED` |
| `DELETE /cart/items/:id` | Customer | *version* | `CART_CHANGED`, `CART_LINE_NOT_FOUND` |
| `POST /cart/items/:id/save` | Customer | *version*. Moves the line to the wishlist | `CART_CHANGED`, `CART_LINE_NOT_FOUND`, `KIT_NOT_FOUND`, `WISHLIST_LIMIT` |
| `DELETE /cart` | Customer | *version* | `CART_CHANGED` |
| `POST /cart/merge` | Customer | `items` like the preview; *operation key*. Reply: `results` with `accepted`, `changed`, or `rejected`, `replayed`, and `cart` | `IDEMPOTENCY_CONFLICT` |
| `POST /cart/coupon` | Customer | `code`, *version* | `CART_CHANGED`, `EMPTY_CART`, `INVALID_COUPON` |
| `DELETE /cart/coupon` | Customer | *version* | `CART_CHANGED` |

## Customer account

All endpoints need a signed-in user and return only that user's records.

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `GET /users/me/addresses`, `GET …/:id` | None | Addresses, default first | `ADDRESS_NOT_FOUND` |
| `POST /users/me/addresses` | `recipientName`, `phone`, `building`, `line1`, `line2?`, `locality?`, `landmark?`, `city`, `state`, `postalCode`, `countryCode?` (IN), `deliveryInstructions?`, `label?` (`HOME`, `WORK`, `OTHER`), `labelName?`, `isDefault?` | 201, the address | `ADDRESS_LIMIT` |
| `PATCH /users/me/addresses/:id` | The whole address and its *version* | The address | `ADDRESS_NOT_FOUND`, `ADDRESS_CHANGED` |
| `PUT /users/me/addresses/:id/default` | None | The address | `ADDRESS_NOT_FOUND` |
| `DELETE /users/me/addresses/:id` | None | `removed` | `ADDRESS_NOT_FOUND`, `ADDRESS_IN_USE` |
| `GET /wishlist` | Query: `page`, `limit` 1–48 (12) | Saved kits with current price and availability | |
| `GET /wishlist/ids` | None | `productIds` of all saved kits | |
| `PUT /wishlist/items/:productId`, `DELETE /wishlist/items/:productId` | None. A repeat has no further effect | `saved` | `KIT_NOT_FOUND`, `WISHLIST_LIMIT` |
| `POST /wishlist/items/:productId/move` | `variantId`, `addOns?`, `quantity?` | Cart | `WISH_NOT_FOUND`, and the errors of adding |
| `GET /subscriptions`, `GET /subscriptions/:id` | None | Up to 50, or one | |
| `POST /products/:slug/reviews` | `orderNumber`, `orderItemId`, `rating` 1–5, `title?`, `body` | 201, pending review | `PURCHASE_NOT_FOUND` |

## Delivery (public)

Both only read, and share a limit of 90 requests per minute. See [40](40-DELIVERY-SERVICEABILITY.md) and [41](41-ADDRESS-AND-DELIVERY-SLOTS.md).

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `GET /delivery/serviceability` | Query: `pincode` | `status` (`SERVICEABLE`, `NOT_SERVICEABLE`, `TEMPORARILY_UNAVAILABLE`), `message`, and for a known area `delivery` amounts, `slotsAvailable`, `firstDate?` | `INVALID_PIN` |
| `GET /delivery/slots` | Query: `pincode`, `date?` (YYYY-MM-DD) | `status`, `timeZone`, bookable `dates` with a state, and with a date its `slots` | `INVALID_PIN`, `INVALID_WINDOW` |

## Checkout and orders

`/checkout` is for customer accounts. Staff get `403 FORBIDDEN`. See [42](42-CHECKOUT-ARCHITECTURE.md) and [43](43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md). Quote errors are `CHECKOUT_NOT_CONFIGURED` (503), `EMPTY_CART`, `CART_CHANGED`, `ADDRESS_NOT_FOUND`, `NOT_SERVICEABLE`, `DELIVERY_PAUSED`, `SLOT_UNAVAILABLE`, `CART_REVIEW_REQUIRED`, `STOCK_UNAVAILABLE`, `STOCK_UNKNOWN`, `INVALID_COUPON`, and `MINIMUM_ORDER`.

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `POST /checkout/quote` | `addressId`, `slotId`, *version* of the cart | Items, `pricing`, `charge`, address, window, `holdSeconds`, `revisions`, `fingerprint`. Writes nothing | Quote errors |
| `POST /checkout/sessions` | The same and `fingerprint`; header `Idempotency-Key` (required) | 201, or 200 for a repeat: the session. At most 20 per 15 minutes | Quote errors, `QUOTE_CHANGED` (with `error.current`), `IDEMPOTENCY_CONFLICT`, `INVALID_IDEMPOTENCY_KEY`, `TOO_BUSY`, `TRANSACTIONS_UNAVAILABLE` |
| `GET /checkout/sessions/current` | None | The open session, or `null` | |
| `GET /checkout/sessions/:id` | None | `status`, `reason?`, `expiresAt`, `serverTime`, items, `pricing`, address, delivery | `CHECKOUT_NOT_FOUND` |
| `POST /checkout/sessions/:id/cancel` | None. A repeat changes nothing | The session | `CHECKOUT_NOT_FOUND`, `CHECKOUT_ENDED` |

### Orders

See [45](45-ORDER-MANAGEMENT-ARCHITECTURE.md). Every change needs a CSRF token. Another customer's reference answers `NOT_FOUND`.

| Method and path | Request | Response | Errors |
| --- | --- | --- | --- |
| `POST /orders` | `checkoutSessionId`, `paymentMethod` (`cod`), `fingerprint`; header `Idempotency-Key`. Customer only | 201, or 200 for a repeat: `orderNumber`, `status`, `paymentMethod`, `paymentStatus`, `delivery`, `pricing` | `CHECKOUT_NOT_FOUND`, `CHECKOUT_ENDED`, `QUOTE_CHANGED`, `IDEMPOTENCY_CONFLICT`, `INVALID_IDEMPOTENCY_KEY`, `PAYMENT_METHOD_UNAVAILABLE`, `BATCH_BLOCKED`, `TOO_BUSY`, `TRANSACTIONS_UNAVAILABLE` |
| `GET /orders` | Query: `view` (all, active, delivered, cancelled), `page`, `limit` 1–50 (50) | Order list with `canCancel`, page | |
| `GET /orders/:number` | None | Items, address, prices, payment, history, `version`, `canCancel`, `cancelBefore?`, `cancellation?` | |
| `GET /orders/:number/timeline` (and `/tracking`) | None | Status, history, delivery window | |
| `GET /orders/:number/receipt` | None | Order details as a text file | |
| `POST /orders/:number/cancel` | *version*, `reason?`. A repeat changes nothing | Order | `ORDER_CHANGED`, `CANCELLATION_UNAVAILABLE` |
| `POST /orders/:number/reorder` | `{}`; header `Idempotency-Key` | Per line: `requested`, `added`, `previousUnitMinor`, `unitMinor?`, `priceChanged`, `recipeChanged`, `code?`; and the cart | `IDEMPOTENCY_CONFLICT` |

## Administration

Every `/admin` endpoint needs the `ADMIN` role.

| Method and path | Request | Errors |
| --- | --- | --- |
| `GET /admin/overview` | None. Returns customers, orders, active subscriptions | |
| `GET /admin/products` | Query: `q`, `status`, `category`, `page`, `limit` 1–100 (25) | |
| `POST /admin/products` | `slug`, `name`, and any other product field. Creates a draft | `CONFLICT` |
| `GET /admin/products/:id`, `GET …/:id/preview` | None. The product with its publication checklist, or as customers would see it | |
| `PATCH /admin/products/:id` | Changed fields, *version* | `CATALOGUE_CHANGED`, `PRODUCT_ARCHIVED`, `PUBLICATION_BLOCKED`, `CONFIGURATION_RESERVED` |
| `POST /admin/products/:id/publish` | *version* | `CATALOGUE_CHANGED`, `PRODUCT_ARCHIVED`, `PUBLICATION_BLOCKED` |
| `POST /admin/products/:id/unpublish` | *version*. Also restores an archived product as a draft | `CATALOGUE_CHANGED` |
| `DELETE /admin/products/:id` | *version*. Archives | `CATALOGUE_CHANGED` |
| `GET /admin/categories`, `/recipes`, `/ingredients`, `/add-ons`, `/suppliers` | Query: `q`, `state` (active, inactive, archived), `page`, `limit` 1–100 (25) | |
| `POST` on the same five | `slug`, `name`, and the [fields of the record](21-PRODUCT-AND-RECIPE-MODELS.md) | `CONFLICT` |
| `GET`, `PATCH …/:id` | Changed fields, *version* on edit. `GET` also lists what uses the record | `CATALOGUE_CHANGED`, `RECORD_IN_USE` |
| `DELETE …/:id` | *version*. Archives | `CATALOGUE_CHANGED`, `RECORD_IN_USE` |
| `POST /admin/categories/reorder` | `items` `[{ id, version }]` in the new order | `CATALOGUE_CHANGED` |
| `GET /admin/media/settings` | None. Whether uploads are set up, types, and size limit | |
| `POST /admin/media` | Query: `name`, `alt?`. Body: JPEG, PNG, or WebP up to 5 MiB | `INVALID_IMAGE`, `UNSUPPORTED_IMAGE`, `IMAGE_UPLOAD_FAILED`, `IMAGE_SERVICE_UNAVAILABLE` |
| `DELETE /admin/media/:id` | None. Only a picture that nothing uses | `MEDIA_IN_USE`, `IMAGE_REMOVAL_FAILED`, `IMAGE_SERVICE_UNAVAILABLE` |
| `GET /admin/reviews` | Query: `status` (pending), `cursor` | |
| `PATCH /admin/reviews/:id` | `status`: published or rejected | |
| `GET /admin/coupons` | Query: `q`, `phase` (running, scheduled, expired, inactive, archived), `page`, `limit` 1–100 (25). Archived ones only with `phase=archived` | |
| `GET /admin/coupons/:id` | None. Rules, state, counters, and author | `COUPON_NOT_FOUND` |
| `POST /admin/coupons` | `code`, `discountType`, `amountMinor` or `discountBasisPoints`, `startsAt`, `expiresAt`; optional `description`, `maxDiscountMinor`, `minimumSubtotalMinor`, `productIds`, `categoryIds`, `totalLimit`, `perCustomerLimit`, `firstOrderOnly`, `state` (inactive) | `CONFLICT` |
| `PATCH /admin/coupons/:id` | The same fields without `code`; *version* | `COUPON_NOT_FOUND`, `CATALOGUE_CHANGED` |
| `DELETE /admin/coupons/:id` | *version*. Archives | `COUPON_NOT_FOUND`, `CATALOGUE_CHANGED` |
| `POST /admin/coupons/preview` | A discount rule and `sampleMinor`. Returns the discount for that amount | |
| `GET /admin/orders` | Query: `page`, `limit` 1–50 (20), `status`, `paymentStatus`, `q` (reference, email, phone, or name), `deliveryDate`, `from`, `to`, `sort` (newest, oldest, delivery) | |
| `GET /admin/orders/:number` | None. Includes customer, payments, allowed `actions`, `exception?`, ingredients with batches, and history with staff notes | |
| `POST /admin/orders/:number/transition` | *version*, `status`, `reason` (needed for `delivery_failed` and `fulfillment_exception`), `packingConfirmed: true` (needed for `packed`); header `Idempotency-Key` | `INVALID_ORDER_TRANSITION`, `ORDER_CHANGED`, `PAYMENT_REQUIRED`, `INVENTORY_NOT_ISSUED`, `RESERVATION_CLOSED`, `BATCH_BLOCKED`, `IDEMPOTENCY_CONFLICT` |
| `POST /admin/orders/:number/issue-inventory` | *version*; header `Idempotency-Key` | `INVALID_ORDER_TRANSITION`, `ORDER_CHANGED`, `INVENTORY_ALREADY_ISSUED`, `RESERVATION_CLOSED`, `BATCH_BLOCKED` |
| `POST /admin/orders/:number/cancel` | *version*, `reason`; header `Idempotency-Key` | `ORDER_CHANGED`, `CANCELLATION_UNAVAILABLE` |
| `POST /admin/orders/:number/resolve-exception` | *version*, `action` (resume, reallocate), `reason`; header `Idempotency-Key` | `INVALID_ORDER_TRANSITION`, `ORDER_CHANGED`, `STOCK_UNAVAILABLE`, `RESERVATION_CLOSED`, `BATCH_BLOCKED` |
| `POST /admin/orders/:number/cod-collection` | `amountMinor` (the exact total), `reference?`, `note?`; header `Idempotency-Key` | `CASH_COLLECTION_UNAVAILABLE`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_ALREADY_COMPLETED`, `IDEMPOTENCY_CONFLICT` |

## Payments

See [payment architecture](50-PAYMENT-ARCHITECTURE.md). Amounts are never accepted from a customer. No endpoint sets a payment to paid.

| Method and path | Access and request | Response | Errors |
| --- | --- | --- | --- |
| `POST /checkout/sessions/:id/payment-attempts` | Customer, own checkout. `fingerprint`; header `Idempotency-Key`. At most 30 per 15 minutes | `provider`, `mode`, public `keyId`, `providerOrderId`, `orderNumber`, `amountMinor`, `currency`, `expiresAt`, `customer` | `PAYMENT_METHOD_UNAVAILABLE`, `PAYMENT_PROVIDER_UNAVAILABLE`, `CHECKOUT_EXPIRED`, `QUOTE_CHANGED`, `PAYMENT_IN_PROGRESS`, `PAYMENT_ALREADY_COMPLETED`, `PAYMENT_RECONCILIATION_REQUIRED` |
| `POST /payments/razorpay/verify` | Customer, own order. `orderNumber`, `razorpayOrderId`, `razorpayPaymentId`, `razorpaySignature`. At most 60 per 15 minutes | The payment status below | `PAYMENT_SIGNATURE_INVALID`, `PAYMENT_AMOUNT_MISMATCH`, `PAYMENT_CURRENCY_MISMATCH`, `NOT_FOUND` |
| `POST /payments/razorpay/webhook` | Razorpay's signature in `X-Razorpay-Signature`. No session, no CSRF. Raw body up to 256 KB | `received`, `duplicate` | `PAYMENT_SIGNATURE_INVALID`, `PAYMENT_CONFIGURATION_INVALID` |
| `GET /orders/:number/payment` | Owner | `status`, `message`, amounts, masked `reference?`, `attempts`, `refunds`, `canRetry`, `retry?`, `document?` | `NOT_FOUND` |
| `GET /orders/:number/invoice`, `GET /admin/orders/:number/invoice` | Owner, or admin | PDF: payment receipt or order summary. Not cached | `NOT_FOUND`, `DOCUMENT_NOT_AVAILABLE` |
| `GET /admin/payments` | Admin. `page`, `limit`, `q`, `method`, `status`, `from`, `to`, `attention` | Payments, page | |
| `GET /admin/payments/summary` | Admin. `from`, `to` | Totals of stored records. Success rate = paid / (paid + lapsed) online orders | |
| `GET /admin/payments/:id` | Admin | Payment, attempts, refunds, history, cash collection, check state | `NOT_FOUND` |
| `POST /admin/payments/:id/reconcile` | Admin. Header `Idempotency-Key` | The payment after asking the gateway | `PAYMENT_PROVIDER_UNAVAILABLE`, `PAYMENT_CONFIGURATION_INVALID` |
| `GET /admin/payments/:id/refunds` | Admin | Refunds | `NOT_FOUND` |
| `POST /admin/payments/:id/refunds` | Admin. `amountMinor` (at least 100), `reason`, `attemptId?` for an extra charge, `offlineReference?` (required for cash); header `Idempotency-Key` | 201, or 200 for a repeat: the refund | `PAYMENT_NOT_CAPTURED`, `REFUND_AMOUNT_EXCEEDED`, `REFUND_ALREADY_REQUESTED`, `REFUND_NOT_ALLOWED`, `IDEMPOTENCY_CONFLICT` |

### Delivery administration

A change that would end open checkouts answers `409 CHECKOUTS_ACTIVE` unless `endCheckouts` is `true`. Stale versions answer `409`.

| Method and path | Request | Errors |
| --- | --- | --- |
| `GET /admin/delivery-zones` | Query: `q` (name, city, or a whole PIN code), `state`, `page`, `limit` 1–100 (25) | |
| `POST /admin/delivery-zones` | `name`, `postalCodes`, `baseFeeMinor`, `leadTimeMinutes`, `deliveryDays`; optional `city`, `stateName`, `minimumSubtotalMinor`, `freeDeliveryFromMinor`, `closedDates`, `paused`, `pauseNote`, `state` (inactive) | `PIN_OVERLAP` |
| `GET`, `PATCH /admin/delivery-zones/:id` | Changed fields, *version* | `NOT_FOUND`, `PIN_OVERLAP`, `CHECKOUTS_ACTIVE` |
| `DELETE /admin/delivery-zones/:id` | *version*, `endCheckouts?`. Archives | `CHECKOUTS_ACTIVE` |
| `GET /admin/delivery-slots` | Query: `q` (area name), `zoneId`, `date`, `view` (upcoming, past, inactive, archived), `page`, `limit` | |
| `POST /admin/delivery-slots` | `zoneId`, `date`, `startTime`, `endTime`, `cutoffMinutes`, `capacity`; `surchargeMinor?`, `state?` | `CONFLICT` |
| `POST /admin/delivery-slots/generate` | `zoneId`, `from`, `to`, `days`, `windows`, `capacity`, `cutoffMinutes`, `surchargeMinor?`. Reply: `created`, `existing`, `skipped` | |
| `GET`, `PATCH /admin/delivery-slots/:id` | Changed fields, *version* | `SLOT_NOT_FOUND`, `SLOT_BOOKED`, `CONFLICT`, `CHECKOUTS_ACTIVE` |
| `DELETE /admin/delivery-slots/:id` | *version*, `endCheckouts?`. Archives | `SLOT_NOT_FOUND`, `SLOT_BOOKED`, `CHECKOUTS_ACTIVE` |

### Inventory

All paths start with `/admin/inventory`. Lists take `page` and `limit` 1–100 (25). Quantities in replies are in the base unit. Every `POST` except the last one needs an *operation key* and can answer `IDEMPOTENCY_CONFLICT`, `INVALID_IDEMPOTENCY_KEY`, `TOO_BUSY`, or `TRANSACTIONS_UNAVAILABLE`.

| Method and path | Request | Errors |
| --- | --- | --- |
| `GET /summary` | None. Totals and the known value of the stock | |
| `GET /check` | None. Compares balances, movements, and reservations. Repairs nothing | |
| `GET /operators` | None. Administrators who moved stock, for the filter | |
| `GET /ingredients` | Query: `q`, `level` (`OK`, `REORDER`, `LOW`, `OUT`) | |
| `GET /batches` | Query: `q`, `ingredient`, `supplier`, `status`, `expiry`, `stock`, `sort` | |
| `POST /batches` | `ingredientId`, `quantity`, `unit`, `expiresOn` (unless non-expiring), `supplierId?`, `reference?`, `lotNumber?`, `receiptReference?`, `costMinor?`, `receivedOn?`, `manufacturedOn?`, `storageLocation?`, `note?`. 201, or 200 for a repeat | `CONFLICT` |
| `GET /batches/:id` | None. Batch with its open reservations | `NOT_FOUND` |
| `POST /batches/:id/adjust` | `type` (`COUNT`, `FOUND`, `MISSING`, `DAMAGED`, `WASTE`), `quantity`, `unit`, `reason`, `wasteReason` (waste only), *version* | `BATCH_CHANGED`, `BATCH_CLOSED`, `STOCK_RESERVED` |
| `POST /batches/:id/status` | `status`, `reason`, *version* | `BATCH_CHANGED`, `INVALID_BATCH_STATUS`, `BATCH_NOT_EMPTY` |
| `GET /movements` | Query: `ingredient`, `batch`, `reservation`, `type`, `actor`, `from`, `to` | |
| `GET /reservations`, `GET /reservations/:id` | Query: `state`, `ingredient`, `batch`, `attention`, `from`, `to` | `NOT_FOUND` |
| `POST /reservations/:id/reallocate` | `{}`. Replaces blocked batches of an order, all or nothing | `RESERVATION_CLOSED`, `RESERVATION_NOT_BLOCKED`, `STOCK_UNAVAILABLE` |
| `GET /alerts` | Query: `state` (`OPEN`), `type` | |
| `POST /alerts/:id/acknowledge` | `{}`. Marks as seen | `NOT_FOUND` |

There is no route to create, commit, or consume a reservation. Orders do that. Placing an order can also answer `STOCK_UNKNOWN` when a recipe or extra has no complete ingredient list.

## Planned endpoints

These are proposals. Each phase confirms its request and response schemas before building. Role and ownership rules below are fixed. Paged lists use a cursor.

| Phase | Method and path | Role | Request | Response | Rules and errors |
| --- | --- | --- | --- | --- | --- |
| 11 | `GET /menus` | Public | Week, postal code | Menu, cutoff | |
| 11 | `GET`, `POST /admin/menus`; `PATCH …/:id` | Admin | Week, zone, kits, cutoff | Menu | 409 duplicate week |
| 11 | `POST /subscriptions` | Customer | Plan, address, start, consent | Subscription | Terms are copied from the plan |
| 11 | `PATCH /subscriptions/:id`; `POST …/skip`, `/pause`, `/resume`, `/cancel` | Customer, own | Version | Subscription | 409 after the cutoff |
| 13 | `GET /delivery/assignments`, `GET …/:id` | Agent, assigned only | Date, cursor | Minimum details to deliver | 404 if not assigned |
| 13 | `POST /delivery/assignments/:id/events` | Agent, assigned only | Picked up, arrived, delivered, or failed with reason | Assignment | Idempotency key; 409 invalid step |
| 13 | `GET`, `POST /admin/delivery-agents`; `POST /admin/orders/:number/assignment` | Admin | Agent details or agent ID | Agent or assignment | 409 already assigned |
| 14 | `GET /admin/users`; `PATCH …/:id/status` | Admin | Search, cursor; status, reason | Users | Audit entry; no role changes |
| 14 | `GET /admin/reports/:name` | Admin | Dates | Totals from orders and payments | 422 long range |
| 14 | `GET /admin/audit-logs` | Admin | Person, record, cursor | Entries | Read only. Catalogue changes are recorded since Phase 4 |
| 15 | `GET /notifications`; `PATCH …/:id` | Customer, own | Cursor; read flag | Notifications | |
| 15 | `GET`, `POST /support/tickets`; `POST …/:id/messages` | Customer, own | Subject, message, order | Ticket | 429 limits |
| 15 | `GET /admin/support/tickets`; `PATCH …/:id` | Admin | Status, cursor | Tickets | |
