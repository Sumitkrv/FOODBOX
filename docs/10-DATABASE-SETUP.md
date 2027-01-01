# 10. Database setup

For the schema, see [04](04-DATABASE-DESIGN.md). Run commands from the repository root in PowerShell.

## Why a replica set

Sign-in renewal, carts, checkout, stock changes, cancellations, and review moderation change several records together. MongoDB supports this only on a replica set. Atlas clusters already are one. A normal local installation is not, so the README starts a separate local server with `--replSet`.

The API refuses to start with accounts enabled on a server that is not a replica set. Stock is never changed without a transaction.

## Local server

Follow [step 2 of the README](../README.md#2-start-a-database). `npm --prefix server run db:init-local` sets up the replica set. It works only with a server on this computer and can be repeated safely.

Your existing MongoDB service and its data are not touched, because the new server uses another port and folder.

## MongoDB Atlas

1. Create a cluster. The free tier is enough for development.
2. Under **Database Access**, create a user that can read and write only the FOODBOX database.
3. Under **Network Access**, allow your current IP address. Do not allow every address.
4. Under **Connect > Drivers**, copy the connection string into `MONGODB_URI` in `server/.env`. Encode special characters in the password.
5. Set `MONGODB_DB_NAME=foodbox_dev`.
6. Run the setup and check commands:

```powershell
npm --prefix server run db:indexes
npm run seed:dev -- --publish-demo
npm run dev:server
```

In another window:

```powershell
Invoke-RestMethod http://127.0.0.1:4000/api/v1/health/ready
```

`status` should be `ready`. Atlas itself has not been tested in this project yet.

## Indexes

`npm --prefix server run db:indexes` creates missing indexes. It never deletes an index or a record. Run it after each update that changes a model. If existing records break a new unique rule, it stops and reports the model.

## Demo products

| Command | Result |
| --- | --- |
| `npm run seed:dev -- --dry-run` | Checks the data. Writes nothing |
| `npm run seed:dev` | Adds missing records as hidden drafts |
| `npm run seed:dev -- --publish-demo` | Adds missing records and shows them in the store |

The seed adds 8 categories, 41 ingredients, 3 add-ons, and 9 meal kits from `src/lib/data.js`.

- Records are matched by their slug. Existing records are never changed, even if the seed data changes.
- It does not run when `NODE_ENV` is `production`, or when the database name contains `prod` or `live`.
- It creates no users, orders, reviews, or payments.
- Allergens, storage advice, and shelf life stay empty because the source has none. Kits are marked as awaiting allergen review.
- Stock starts empty. For development only, add sample stock as described below.

To check the result, run the first command below. `9` is expected after publishing into an empty database.

```powershell
(Invoke-RestMethod "http://127.0.0.1:4000/api/v1/products").meta.total
```

### Sample stock for development

```powershell
npm --prefix server run seed:inventory -- --dry-run
npm --prefix server run seed:inventory
```

It needs an [administrator](#create-the-first-administrator), because every stock movement names a person. It receives one batch for each ingredient, clearly labelled `SAMPLE DATA - not real`. Quantities, dates, and the supplier are made up. It never changes existing batches and refuses to run in production.

## Create the first administrator

```powershell
npm --prefix server run admin:bootstrap
```

Use an email address you control. The command asks for everything else, including a password of at least 8 characters, which it does not show. See [staff accounts](16-AUTHORIZATION-AND-RBAC.md#create-staff-accounts).

## Update a catalogue from an earlier version

Databases from before Phase 4 need one conversion. Preview it first. See the [migration guide](23-CATALOGUE-MIGRATION-GUIDE.md).

```powershell
npm --prefix server run db:catalog
npm --prefix server run db:catalog -- --apply
```

## Update stock from an earlier version

Before Phase 6, FOODBOX counted finished kits. It now counts ingredients in batches, and the old numbers cannot be converted.

1. Make a backup, for example with `mongodump`. Convert the catalogue first if it is older than Phase 4.
2. Stop the API. Create the new indexes and preview the change:

```powershell
npm --prefix server run db:indexes
npm --prefix server run db:inventory
```

3. Apply it. The old counts are copied to the collection `legacystockcounts`, then removed from the products.

```powershell
npm --prefix server run db:inventory -- --apply
```

4. Start the API. Set stock levels and expiry rules under **Admin > Ingredients**, and enter ingredient lists under **Admin > Add-ons**.
5. Count the kitchen and receive real batches under **Admin > Inventory > Add stock**.

**No meal can be ordered until its ingredients are received.** Orders placed before the update reserve nothing. The preview shows how many are open. Record what you pack for them as a correction.

The command can be repeated safely.

## Update for order management (Phase 9)

No data is converted. Create the new collections and indexes, and set `ORDER_COD_ENABLED=true` if orders should be possible:

```powershell
npm --prefix server run db:indexes
```

Orders from before the update keep their status entries and their cash status `pending`, which shows as pending collection.

## Update delivery slots from an earlier version

Phase 8 added delivery areas. Slots saved before have PIN codes and a booked count, and no area. Preview first, make a backup, then apply:

```powershell
npm --prefix server run db:delivery
npm --prefix server run db:delivery -- --apply
npm --prefix server run db:indexes
npm --prefix server run delivery:check
```

- Bookings become committed places, so planned deliveries stay.
- Slots that are still ahead get an area named `Earlier slots: …`. These areas are **inactive**: check the PIN codes, fee, and days in Admin, and activate them there.
- The original records are copied to `legacydeliveryslots` first. Running it again is safe.

## Sample delivery area for development

```powershell
npm --prefix server run seed:delivery -- --dry-run
npm --prefix server run seed:delivery
```

It creates the area "TEST AREA - not a real FOODBOX area" (PIN codes 999001 and 999002) with windows for the next days. `-- --address-for <email>` also gives an existing customer a made-up address there. It needs an administrator, never changes existing records, and refuses to run in production. Checkout also needs `CHECKOUT_TAX_MODE` in `server/.env`.

## Update accounts from an earlier version

Only needed if your database already had accounts before Phase 3. The first command shows what would change, and the second changes it:

```powershell
npm --prefix server run db:accounts
npm --prefix server run db:accounts -- --apply
```

## Operations that need transactions

| Operation | Records changed together | State |
| --- | --- | --- |
| Email verification, password change and reset | Sessions, user, links | Built |
| Cart changes, merge at sign-in, saving for later | Cart, receipt, wishlist | Built |
| Prepare a checkout | Ingredient, slot, and coupon holds, checkout session, audit event | Built |
| Place an order | Batches, movements, reservations, slot, coupon, session, order, payment, email, cart | Built |
| Cancel, expire, or invalidate a checkout | Session, batches, movements, reservations, slot, coupon | Built |
| Cancel or expire an order | Order, batches, movements, reservation, slot, coupon, payment, email | Built |
| Pack an order | Order, batches, movements, reservation | Built |
| Receive, correct, or block a batch | Batch, movement, audit event | Built |
| Moderate a review | Review, kit rating | Built |
| Record a payment event or refund | Event, payment, refund, order | Phase 10 |
| Create a subscription delivery | Cycle, stock, slot, order | Phase 11 |
| Assign or complete a delivery | Assignment, order, cash | Phase 13 |

Calls to outside services, such as payments, must stay outside the transaction.
