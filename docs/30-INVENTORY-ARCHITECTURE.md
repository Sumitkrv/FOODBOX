# 30. Inventory architecture

FOODBOX counts the stock of **ingredients**, not of finished meal kits. Whether a meal can be ordered is worked out from its recipe and the ingredient batches on the shelf.

Related: [batches and FEFO](31-STOCK-BATCH-AND-FEFO-DESIGN.md), [reservations](32-RESERVATION-AND-CONCURRENCY.md), [daily work](33-SUPPLIER-AND-STOCK-OPERATIONS.md), [test results](34-PHASE-06-VERIFICATION.md).

## Records

```mermaid
erDiagram
  INGREDIENT ||--o{ STOCK_BATCH : "is stored in"
  SUPPLIER |o--o{ STOCK_BATCH : delivered
  STOCK_BATCH ||--|{ STOCK_MOVEMENT : "is explained by"
  INVENTORY_RESERVATION ||--|{ ALLOCATION : contains
  ALLOCATION }o--|| STOCK_BATCH : "sets aside part of"
  INVENTORY_RESERVATION |o--o| ORDER : "belongs to"
  INGREDIENT ||--o{ INVENTORY_ALERT : "is reported by"
  RECIPE }o--|{ INGREDIENT : "needs amounts of"
```

| Collection | Purpose |
| --- | --- |
| `ingredients` | The existing ingredient list. It gained an expiry rule, a low-stock level, a reorder level, and a warning time. There is no second list |
| `suppliers` | Who delivers. Private contact details |
| `stockbatches` | One delivery of one ingredient, with two balances: on hand and reserved |
| `stockmovements` | The ledger. One permanent line for every change of a batch |
| `inventoryreservations` | What an order or a temporary hold needs, and which batches it uses |
| `inventoryalerts` | Low stock, early expiry, and expired stock |

**Available** is always calculated: on hand minus reserved, in batches that may be used. It is never stored, so it cannot disagree with the batches.

Allocations are stored inside their reservation. They change only together with it, and one reservation has at most 2,000.

## Quantities

- Stock is stored as whole thousandths of the base unit: gram, millilitre, piece, or pack. `1.5 kg` becomes `1500000`.
- Typed numbers are converted digit by digit, not with floating-point arithmetic. A value finer than 0.001 g or ml is refused, not rounded.
- Grams never become millilitres or pieces. Packs are counted, because the recipes do not state their weight.
- Recipe amounts are scaled to the nearest thousandth, and pieces round up. Seven thirds of an onion are three onions.
- The ingredient list on the product page and the reservation use the same function, so customers see what is set aside.

## From a choice to ingredients

`calculateIngredientRequirements` takes only products, serving sizes, extras, and counts. It adds the recipe for the chosen size and the ingredients of the extras, then multiplies by the number of kits. When several meals share an ingredient, their needs are added together before stock is checked.

If a recipe or an extra has no ingredient list, the need is **unknown** and the selection cannot be ordered. The missing amount is not guessed.

## What customers see

| State | Meaning |
| --- | --- |
| `AVAILABLE` | The selection can be made from usable stock |
| `UNAVAILABLE` | The size, the extras, or the number of kits cannot be made right now. The reason says which |
| `UNKNOWN` | Facts are missing, or stock could not be read. The meal cannot be ordered |

- Nothing about batches, quantities, suppliers, or costs is in a public reply. The product quote and the cart give the largest number that can be ordered, up to 25 kits, as they did before. The availability endpoint gives no number.
- Reading availability never reserves anything. Stock is decided again when the order is placed.
- No restocking date is shown, because nobody has recorded one.

**Lists of products** use one shared answer for all serving sizes. It takes four database queries for any number of products, stays in memory for up to five seconds, and is dropped at once after a stock change in the same process. With several API processes, another process can be up to five seconds behind. The product page, quote, cart, and checkout always read the batches directly.

## Files

| File in `server/src` | Task |
| --- | --- |
| `services/stock-ledger.js` | The only function that changes a balance. It writes the movement too |
| `services/stock-requirements.js` | From a selection to ingredient amounts |
| `services/stock-allocation.js` | Which batches may be used, and in which order |
| `services/reservations.js` | Hold, commit, release, expire, consume, invalidate, reallocate |
| `services/order-inventory.js` | Connects orders with reservations |
| `services/stock-batches.js` | Receive, adjust, waste, quarantine, recall, archive |
| `services/availability.js`, `stock-view.js` | Answers for customers |
| `services/stock-alerts.js`, `inventory-jobs.js` | Alerts and the background job |
| `services/stock-valuation.js`, `stock-reads.js`, `stock-check.js` | Costs, admin lists, and the consistency check |
| `routes/inventory.js`, `validators/inventory.js` | Admin routes and their input rules |

## Security

- Every inventory and supplier route needs the `ADMIN` role, checked by the API. Delivery agents and customers get `403`.
- The person who made a change comes from the session. A request that names an operator is refused.
- Every change needs a CSRF token and its own operation key. Edits of a batch also need its version.
- There is no route that creates, commits, or consumes a reservation with free quantities.
- Audit events name the person, action, record, and changed fields, never contact details or costs.

## Replaced in this phase

Earlier versions counted finished kits per serving size. `stockQuantity`, the stored `available` value, and `PATCH /admin/products/:id/stock/:sku` no longer exist. A count of kits does not say which batch is on the shelf, so it cannot be converted. The [upgrade](10-DATABASE-SETUP.md#update-stock-from-an-earlier-version) keeps the old numbers for comparison.
