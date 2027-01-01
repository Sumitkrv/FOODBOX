# 21. Product and recipe models

The schemas in `server/src/models/` are the source of truth. Limits are in `server/src/utils/catalog-fields.js`.

```mermaid
erDiagram
  CATEGORY }o--o{ PRODUCT : groups
  RECIPE ||--o{ PRODUCT : "cooked as"
  RECIPE }o--|{ INGREDIENT : "needs amounts of"
  PRODUCT ||--|{ SERVING_SIZE : "sold as"
  PRODUCT }o--o{ ADD_ON : offers
  ADD_ON }o--o{ INGREDIENT : "made of"
  MEDIA_ASSET |o--o{ PRODUCT : shows
  PRODUCT ||--o{ REVIEW : receives
```

A product is stored in the `mealkits` collection. The name predates Phase 4 and was kept, because carts and orders refer to it.

## Product

| Field | Rule |
| --- | --- |
| `slug` | Address name. Unique, and never changes |
| `name`, `shortDescription`, `description` | Up to 120, 200, and 2,000 characters |
| `categories` | Up to 5. The first one appears in the page path |
| `recipe` | One recipe. Several products may share it |
| `photos` | Up to 8, each with a description. The first is the main picture |
| `configurations` | Serving sizes, up to 20 |
| `addOns` | Accepted add-ons, up to 25 |
| `featured`, `sortOrder` | Placement chosen by the team, not a sales figure |
| `status`, `publishedAt` | Changed only by publishing, unpublishing, or archiving |
| `revision` | Counts the changes of content |
| `catalogPriceMinor`, `ratingAverage`, `ratingCount`, `facts` | Calculated by the API |

### Serving size

| Field | Rule |
| --- | --- |
| `sku` | The variant ID, such as `KIT-DAL-TADKA-2`. Created once and never changed |
| `label`, `servings` | A name that is unique in the product, and 1 to 20 servings |
| `priceMinor` | Whole paise |
| `compareAtMinor` | Optional earlier price. It must be higher than the price |
| `enabled` | A disabled size is hidden from customers |

Whether a size can be ordered is calculated from [ingredient stock](30-INVENTORY-ARCHITECTURE.md) and never stored here. A size cannot be removed while open orders use it. Switch it off instead.

### Offered add-on

`maxQuantity` can lower the add-on's own limit for one product. `variants` limits the add-on to some serving sizes, and an empty list means all of them.

## Recipe

| Field | Rule |
| --- | --- |
| `servings` | How many servings the amounts below are for |
| `ingredients` | 1 to 80 lines: ingredient, amount, unit, note, and scaling |
| `steps` | 1 to 40 in order, each with optional minutes, tip, and picture |
| `prepMinutes`, `cookMinutes`, `difficulty`, `spiceLevel`, `equipment` | Cooking details |
| `dietType`, `dietaryTags` | Set by a person, never guessed from the name. `vegan` with milk is refused, for example |
| `nutrition` | Per serving. A missing value means unknown, not zero |
| `allergenCodes`, `allergenReviewedAt`, `crossContactNote` | From a fixed list of 14 allergens |
| `storageInstructions`, `shelfLifeDays` | Optional |

Amounts are stored in the base unit of the ingredient: grams, millilitres, pieces, or packs. A form may send kilograms or litres, and the API converts them.

**Scaling.** Amount for a kit = amount ÷ recipe servings × kit servings. A line marked `fixed` stays the same, such as one bay leaf for the whole pot. The page shows a rounded amount, with the exact one when they differ.

**Allergens.** The list shown to customers joins the recipe's own codes with those of its ingredients. It counts as reviewed only when a person ticked the review box. When the ingredients or allergens of a recipe change, the review ends and the form asks for it again.

## Ingredient, category, and add-on

| Record | Main fields |
| --- | --- |
| Ingredient | Name, base unit, preferred unit, allergens, storage and handling, internal source note, expiry rule, low-stock limit, reorder level, warning days. The base unit is fixed once the ingredient is used |
| Category | Name, description, picture, icon, position. `active`, `inactive`, or `archived` |
| Add-on | Name, price, smallest and largest quantity per kit, ingredients, nutrition, and allergens per unit. It can be ordered only with an ingredient list |

## Media asset

One record per uploaded file: provider, public ID, address, size in pixels and bytes, original name, uploader. See [22](22-MEDIA-UPLOAD-SETUP.md).

## Orders

Orders copy names, prices, sizes, and add-ons when they are placed. No catalogue change reaches them.
