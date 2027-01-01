# 23. Catalogue migration guide

Before Phase 4, each meal kit contained its own recipe, ingredients, and add-on prices. They are now separate records. A database from before Phase 4 needs one conversion.

**Until it is converted, its old products are not shown to customers.** A new database does not need this. The seed writes the current form.

## Steps

1. Make a backup, for example with `mongodump`.
2. Stop the API.
3. Preview. This writes nothing:

```powershell
npm --prefix server run db:catalog
```

4. Read the "Please check" and "Not converted" lists.
5. Apply, then update the indexes:

```powershell
npm --prefix server run db:catalog -- --apply
npm --prefix server run db:indexes
```

6. [Update the stock](10-DATABASE-SETUP.md#update-stock-from-an-earlier-version), because finished kits are no longer counted.
7. Start the API and compare a few products with the old ones.

The command names the database it uses. It can be repeated safely: converted kits are skipped, and records edited by an administrator are not overwritten.

## What it does

| Old data in a kit | New place |
| --- | --- |
| Ingredients, steps, times, spice, diet | A recipe with the same address name |
| Ingredient lines without a link | An ingredient with that name and unit |
| Add-ons with their own price | A shared add-on. If the name or price differs, the kit gets its own add-on, so no price changes |
| Nutrition as text | Numbers per serving. Values that cannot be read, or whose basis is unknown, stay empty and are listed |
| Allergen names | Codes from the fixed list. Unknown names are listed, and the review ends |
| Category | List of categories |
| Price, stock, SKU, rating, status, dates | Unchanged |

Each kit is converted in its own transaction. If one fails, it keeps its old form, and the others continue. A copy of every converted record is kept in the collection `legacycatalogrecords`.

A kit that was published but would now fail the checklist becomes a draft, and the report says so.

## After the conversion

- Review the allergen list of each recipe. Meals without a reviewed list are left out by allergen filters.
- Fill in missing nutrition, diet types, and storage instructions.
- Customers' carts keep working, because serving sizes and add-ons keep their IDs.

## Undo

Stop the API and restore the backup. The copies in `legacycatalogrecords` are a second safety net for single records. There is no automatic way back.
