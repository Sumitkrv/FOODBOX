# 33. Suppliers and stock operations

Daily work for administrators. FOODBOX records stock. It does not give food-safety advice, so follow your own rules for storage, expiry, and disposal.

## Pages

| Page | Use |
| --- | --- |
| **Admin > Inventory** | Totals, stock of each ingredient, consistency check |
| **Inventory > Add stock** | Enter a delivery |
| **Inventory > Batches** | Find a batch, correct it, record waste, quarantine or recall it |
| **Inventory > Movements** | The history, filtered by ingredient, type, person, and date |
| **Inventory > Reservations** | What is set aside, and orders that need a decision |
| **Inventory > Alerts** | Low stock, early expiry, expired stock |
| **Admin > Suppliers** | Contacts and the ingredients they deliver |
| **Admin > Ingredients** | Expiry rule, stock levels, and storage notes |

## Set up once

1. Open each ingredient. Set its low-stock limit, reorder level, and how many days before expiry you want a warning. Empty fields give no warning.
2. Mark an ingredient as non-expiring only with a source in the note.
3. Give every add-on its ingredient list. An add-on without one cannot be ordered.
4. Add suppliers. Only the name is required.

## Receive a delivery

1. Choose the ingredient and supplier.
2. Enter the quantity and unit, such as `12.5 kg`.
3. Enter the expiry date from the package. If there is none, do not guess: ask the supplier.
4. Enter the lot number, delivery note, price of the whole delivery, and storage place if known.
5. Save. The page shows success only after the API has saved the batch and its movement.

## Correct stock

| Type | Enter | Example |
| --- | --- | --- |
| I counted the batch | The counted quantity | 4.8 kg are really on the shelf |
| Found more, something is missing, damaged | The difference | 200 g are missing |
| Thrown away (waste) | The quantity and a waste reason | 1 kg spoiled |

Every correction needs a reason and stays in the history. Stock that is reserved for orders cannot be taken away. Quarantine the batch, give the orders other stock, and then record the correction.

Waste reasons: expired, damaged packaging, spoiled, quality not good enough, lost while handling, and unexplained difference. Waste stores its purchase cost if the cost of the batch is known.

## Quarantine and recall

1. Open the batch, choose to quarantine or recall it, and enter a reason. The batch stops selling at once.
2. Open **Reservations** and tick **Needs a decision**.
3. For each order, press **Use other stock**, or cancel the order. If other stock is short, nothing changes.
4. Make a quarantined batch usable again if it is fine, or record it as waste. A recalled batch can never be used again.

A recall in FOODBOX only stops the stock. It does not contact customers or authorities. The page of the batch lists the open orders that hold it and links to the orders that used it.

## Alerts

| Alert | Condition |
| --- | --- |
| Low stock | Available stock is at or below the level you set |
| Early expiry | Within the warning days you set |
| Expired | The date has passed and stock is left |

Alerts update after each stock change and every minute. They close when the condition ends. Marking an alert as seen does not close it. Expired stock stays recorded until someone records it as waste.

## Value of the stock

The value of a batch is its price × what is left ÷ what was delivered, rounded to a whole paisa. If the price of a batch is missing, the total is marked as **incomplete** with the number of batches left out. This is an internal estimate, not an accounting value. Tax and freight count only if you included them in the price.

## Suppliers

Archive a supplier you no longer use. It keeps its history and cannot be chosen for new deliveries. Suppliers are never deleted. Contact details are visible only to administrators.

## Commands

| Command | Purpose |
| --- | --- |
| `npm --prefix server run inventory:check` | Compare balances, movements, and reservations. Changes nothing |
| `npm --prefix server run db:inventory` | Preview the [upgrade from finished-kit stock](10-DATABASE-SETUP.md#update-stock-from-an-earlier-version) |
| `npm --prefix server run seed:inventory` | Add made-up stock for development. Refused in production |

The sample stock is labelled `SAMPLE DATA - not real`. It needs an administrator account and skips ingredients that already have a sample batch.
