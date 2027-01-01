# 04. Database design

MongoDB with Mongoose. The schemas in `server/src/models/` are the source of truth for built collections. Collections marked **Planned** are designs, not code.

## General rules

- Money is a safe integer in paise (`…Minor`), always INR. Rates are basis points.
- Stock is a safe integer in thousandths of the base unit (`…Milli`).
- Schemas reject unknown fields and limit the length of every list and text field.
- Times are stored in UTC. Delivery windows display in India time.
- Records that people edit have a version. A stale edit returns `409`.
- Orders and checkout sessions store copies of the address, items, prices, and delivery window. These copies cannot be changed.
- Indexes are created with `npm run db:indexes`, not at startup.

## Relationships

```mermaid
erDiagram
  USER ||--o{ SESSION : has
  USER ||--o{ ADDRESS : saves
  USER ||--o{ CART : owns
  USER ||--o{ WISHLIST : saves
  USER ||--o{ ORDER : places
  USER ||--o{ SUBSCRIPTION : holds
  CATEGORY }o--o{ MEAL_KIT : groups
  RECIPE ||--o{ MEAL_KIT : "cooked as"
  RECIPE }o--|{ INGREDIENT : "needs amounts of"
  MEDIA_ASSET |o--o{ MEAL_KIT : shows
  USER ||--o{ AUDIT_EVENT : causes
  MEAL_KIT ||--o{ REVIEW : receives
  CART }o--o{ MEAL_KIT : contains
  CART }o--o| COUPON : applies
  USER ||--o{ CART_RECEIPT : "sent once"
  COUPON ||--o{ COUPON_REDEMPTION : "used in"
  ORDER |o--o| COUPON_REDEMPTION : records
  COUPON }o--o{ MEAL_KIT : "limited to"
  COUPON }o--o{ CATEGORY : "limited to"
  WISHLIST }o--|| MEAL_KIT : saves
  ORDER ||--o{ PAYMENT : "paid by"
  ORDER ||--o{ ORDER_EMAIL : queues
  ORDER }o--o| DELIVERY_SLOT : books
  DELIVERY_ZONE ||--o{ DELIVERY_SLOT : offers
  USER ||--o{ CHECKOUT_SESSION : prepares
  CHECKOUT_SESSION ||--|| INVENTORY_RESERVATION : holds
  CHECKOUT_SESSION ||--|| SLOT_RESERVATION : holds
  CHECKOUT_SESSION |o--o| COUPON_REDEMPTION : holds
  DELIVERY_SLOT ||--o{ SLOT_RESERVATION : "is booked by"
  CHECKOUT_SESSION |o--o| ORDER : becomes
  ORDER ||--o{ REVIEW : verifies
  SUBSCRIPTION_PLAN ||--o{ SUBSCRIPTION : defines
  MEAL_KIT }o--o{ ADD_ON : offers
  ADD_ON }o--o{ INGREDIENT : "made of"
  INGREDIENT ||--o{ STOCK_BATCH : "stored in"
  SUPPLIER |o--o{ STOCK_BATCH : delivered
  STOCK_BATCH ||--|{ STOCK_MOVEMENT : "explained by"
  INVENTORY_RESERVATION }o--|{ STOCK_BATCH : "sets aside"
  ORDER |o--o| INVENTORY_RESERVATION : uses
  INGREDIENT ||--o{ INVENTORY_ALERT : "reported by"
  PAYMENT ||--o{ REFUND : "planned"
  DELIVERY_AGENT ||--o{ DELIVERY_ASSIGNMENT : "planned"
  ORDER ||--o{ DELIVERY_ASSIGNMENT : "planned"
  WEEKLY_MENU }o--o{ MEAL_KIT : "planned"
  SUBSCRIPTION ||--o{ SUBSCRIPTION_DELIVERY : "planned"
```

## Built collections

| Entity | Main fields | Unique rules and key indexes | Retention |
| --- | --- | --- | --- |
| Users | name, email, phone, image, password hash, Google ID, status, role, last sign-in | Unique email; unique Google ID; status and date | Kept until closure; erasure process needed (12) |
| Sessions (`Session`) | user, current token digest, replaced digests (up to 50), device, method, expiry, revoked date and reason | Unique digest; replaced digests; user and last use | Deleted automatically at expiry |
| Verification and reset links (`AuthToken`) | user, purpose, digest, browser digest, expiry | One per user and purpose; unique digest | Deleted at expiry |
| Security events | type, user, request ID, IP digest, reason | User and date; type and date | Deleted after 90 days |
| Sign-in attempts (`AuthAttempt`) | hashed key, count | Key | Deleted at expiry |
| Addresses | recipient, phone, building, lines, locality, landmark, city, state, PIN, label, default flag | One default per user; user and date | Archived on removal |
| Categories | slug, name, description, picture, order, status | Unique slug; status and order | Archived, never deleted |
| Ingredients | slug, name, base unit, display unit, allergens, storage, expiry rule, low-stock and reorder level, warning days, active | Unique slug; active and name | Archived, never deleted |
| Recipes | slug, servings, ingredient lines, steps, times, diet, allergens, nutrition per serving, storage, revision | Unique slug; active and name; ingredient | Archived, never deleted |
| Add-ons | slug, name, price, smallest and largest quantity per kit, nutrition, allergens, active | Unique slug; active and name | Archived, never deleted |
| Meal kits (products) | slug, categories, recipe, pictures, serving sizes, offered add-ons, status, rating, search copy (`facts`) | Unique slug and SKU; status with search words, category, and each stored order; [full list](25-CATALOGUE-SEARCH-ARCHITECTURE.md#indexes) | Archived, never deleted |
| Suppliers | slug, name, contact, address, ingredients, notes, active | Unique slug; active and name; ingredient | Archived, never deleted |
| Stock batches | reference, ingredient, supplier, lot, received, on hand, reserved, cost, dates, status | Unique reference and operation; ingredient, expiry, received (usable stock only); status and expiry; supplier | Archived when empty, never deleted |
| Stock movements | type, batch, change, balances before and after, person or service, reason, operation | One per operation and batch; date with batch, ingredient, and type; reservation | Permanent |
| Inventory reservations | selections, requirements, allocations, state, expiry, order, history | Unique operation; state and expiry; batch and state; order | Kept |
| Inventory alerts | type, ingredient, batch, state, numbers | One open alert per condition; open and type; state and date | Kept after they close |
| Media assets | provider, public ID, address, size, state, uploader | Unique public ID; state and date | Deleted when no record uses the file |
| Audit events | person, action, record, names of changed fields | Record and date; person and date; date | Kept; period to be decided (14) |
| Carts and cart items | user; kit, SKU, add-ons with quantities, quantity, price and content last agreed to; coupon; version | One active cart per customer | Kept while active. Guest carts from before Phase 7 are deleted 30 days after the last change |
| Cart receipts | user, key, kind, fingerprint, results | One per user and key | Deleted after 90 days |
| Checkout sessions | user, cart version, copied items, address, window and prices, revisions, fingerprint, reservations, expiry, status | One open per user; user and key; status and expiry | Ended without an order: deleted after 90 days. Others kept |
| Delivery areas | name, PIN codes, fees, preparation time, days, closed dates, pause, status | A PIN code in one active area | Archived, never deleted |
| Slot reservations | checkout, slot, user, state, expiry, order | One per checkout; slot and state | Kept |
| Coupons | code, note, type, amount, highest discount, smallest amount, products, categories, dates, limits, status, author | Unique code; status and end; date | Archived, never deleted |
| Coupon redemptions | coupon, user, operation, state, amount, order, times | Unique operation; coupon with user and state; coupon with state and expiry | Kept |
| Delivery slots | area, date, start, end, cutoff, capacity, held, committed, surcharge, status | One per area and window; start | Kept |
| Orders and order items | reference, user, checkout, immutable copy of items, address, prices and delivery window; status, stock state, cancellation, exception | Unique reference, checkout session, older quote, and user plus idempotency key; [order indexes](#orders) | Kept; period needs tax advice |
| Order status history | order, number, event, from, to, time, source, actor and role, reason, staff note, operation, request | Unique order and number; event and date | Permanent. Updates and deletes are refused |
| Order operations | actor, key, kind, order, fingerprint, request | Unique actor and key; order and date | Kept |
| Payments | order, attempt, provider, method, amounts captured, refunded, pending and due, status, open problem, gateway operation | One per order and attempt; unique provider order and payment IDs and operation reference | Kept with the order |
| Payment attempts | payment, provider payment ID, status, amount, instrument, error | Unique provider payment ID | Kept |
| Payment events | payment, number, type, from, to, amount, source, actor | Unique payment and number | Permanent. Updates and deletes are refused |
| Refunds | payment, reference, key, amount, reason, channel, status, history, lease | Unique reference, provider refund ID, and admin plus key | Kept |
| Cash collections | order, payment, amount, collector, time, reference | One per order and payment | Permanent |
| Webhook events | provider, event ID, type, needed facts, state | Unique provider and event ID | Deleted after 180 days |
| Payment jobs | kind, record, due time, lease, attempts | One per record and kind | Kept |
| Invoices | order, kind, number, issue date | One per order and kind; unique number | Kept; period needs tax advice |
| Order emails | order, status, attempts, sent date | One per order and status | No cleanup yet |
| Reviews | user, kit, order line, rating, text, status | One per purchased order line | Kept |
| Wishlists | user, kit, name, saved size and extras | One per user and kit; user and date | Until removed. Up to 200 per user |
| Subscription plans | code, version, meals, servings, interval, cutoff, price | One published version per code | Versions kept |
| Subscriptions | user, plan, address, copied terms, consent, status, next date | Unique mandate; user; due date | Kept |

**Serving sizes and add-on offers** are stored inside each meal kit. Recipes are records of their own since Phase 4. See [21](21-PRODUCT-AND-RECIPE-MODELS.md) for every field. Orders from before Phase 9 keep their status entries inside the order. The role is a field on the user.

### Ingredients and add-ons

- Recipes calculate in base units: grams, millilitres, pieces, or packs. Kilograms and litres are for display and are converted with `toBaseQuantity`. "Pack" exists because the source recipes list spice sachets without a weight.
- An ingredient holds **no stock balance**. The [batches](31-STOCK-BATCH-AND-FEFO-DESIGN.md) are the only source.
- Every recipe line points to an ingredient. An ingredient is listed once per recipe.
- An add-on has one price. A new price counts at once for every product and cart, and never for past orders.
- An add-on has a smallest and a largest quantity per kit. A product can lower the largest one.
- Databases from before Phase 4 need [one conversion](23-CATALOGUE-MIGRATION-GUIDE.md).

### Account status

`PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, or `DEACTIVATED`. An account can only be `ACTIVE` when its email is verified. Password hashes, Google IDs, and session counters are left out of queries by default and are always removed from JSON.

Accounts saved before Phase 3 used other names (`active`, `suspended`, `closed`). `npm --prefix server run db:accounts` shows how many need the new names, and adding `-- --apply` updates them. It can be repeated safely. **Until then, those people cannot sign in.**

The collection `refreshsessions` from earlier versions is no longer used. Everyone has to sign in again once. MongoDB removes its old records at their expiry date.

### Validation

- Phone numbers use the international format. PIN codes have six digits and do not start with 0.
- A cart belongs to one customer. The database holds no new guest carts. It holds up to 50 lines of 25 kits.
- An order is saved only if every line, the subtotal, and the total add up. Its copied details cannot be updated.
- An order changes status only as the [state machine](46-ORDER-STATE-MACHINE.md) allows.
- Captured money cannot exceed the payment, and refunds cannot exceed captured money.
- Held and committed places of a slot cannot exceed its capacity.
- An active subscription needs a payment mandate and a next date.

## Orders

| Index on `orders` | Used by |
| --- | --- |
| `orderNumber` (unique) | One order |
| `checkoutSession` (unique, when set) | One order per checkout |
| `user`, `idempotencyKey` (unique, when set) | One order per key |
| `user`, `createdAt` | Customer history |
| `status`, `createdAt` and `createdAt` | Admin list |
| `delivery.startsAt` | Delivery date filter and sorting |
| `address.phone`, `createdAt` | Search by phone |
| `reservation` | Orders that use a blocked batch |

`paymentStatus` is not stored on the order: the newest payment decides it, so the two cannot disagree. Run `npm --prefix server run db:indexes` after updating. No existing data needs converting.

## Planned collections

| Entity (phase) | Main fields | Unique rules and key indexes | Retention |
| --- | --- | --- | --- |
| Weekly menus (11) | week, zone, kits, cutoff, status | One per week and zone | Kept |
| Subscription deliveries (11) | subscription, cycle, choices, slot, status, order | One per subscription and cycle | Kept |
| Delivery agents (13) | user, zones, vehicle, status | One per user | Archived |
| Delivery assignments (13) | order, agent, status, attempt, proof, cash | One active per order; agent and date | Limit proof and location data |
| Notifications (15) | user, type, link, read date | User, read, and date | Delete after a set period |
| Support tickets (15) | user, order, subject, messages, status | Unique number; status and date | Set with the privacy policy |
| Audit log for orders, payments, and users (14) | Like the catalogue audit events | Record and date; person and date | Append only, no secrets |

## Stock rules

1. Adding to the cart checks stock but does not reserve it.
2. Placing an order reserves its ingredients from the usable batches that expire first, in the same transaction as the order. If one ingredient is short, nothing is reserved.
3. Packing takes the reserved ingredients out of the stock. Cancelling before that releases them.
4. After packing, nothing returns by itself. A person records what can still be used.
5. Every change adds a movement. The balances must equal the sum of the movements, and `inventory:check` compares them.

For Phase 10, unpaid online orders can hold stock for a limited time with the same reservations. See [32](32-RESERVATION-AND-CONCURRENCY.md).

See [operations that need transactions](10-DATABASE-SETUP.md#operations-that-need-transactions).

Orders copy the recipe revision, names, and prices, so editing a recipe never changes a past order.

`checkoutquotes` of earlier versions is no longer used. MongoDB removes its records at their expiry. Delivery slots from before Phase 8 need [one conversion](10-DATABASE-SETUP.md#update-delivery-slots-from-an-earlier-version).

## Open questions for the owner

- How long to keep orders, invoices, and support records.
- The process for customer data access and deletion requests.
- Whether one kitchen serves every zone. More than one needs a kitchen field on batches and slots.
