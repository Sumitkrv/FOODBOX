# 20. Catalogue architecture

Built in Phase 4. The database holds the whole catalogue, and administrators edit it in the browser. The field lists are in [21](21-PRODUCT-AND-RECIPE-MODELS.md), and search is in [25](25-CATALOGUE-SEARCH-ARCHITECTURE.md).

## Main decisions

| Decision | Reason |
| --- | --- |
| A recipe is its own record, and a product points to it | Ingredients, steps, times, diet, allergens, and nutrition are written once |
| An add-on is one record with one price | A new price counts for every product at once |
| Each serving size has its own price and a stable ID | A price is never calculated from another size, and past orders keep a valid ID |
| Products keep a small copy of searchable facts (`facts`) | One collection answers a search. Only `refreshFacts` writes the copy, in the same transaction as the change |
| Nothing is deleted | Records are archived, so orders and links stay valid |
| Publishing is a separate action | A draft can be incomplete. A published product cannot |

## How a change travels

```mermaid
flowchart LR
  A[Admin form] -->|changed fields + version| V[Strict validation]
  V --> T{Transaction}
  T --> R[Save the record]
  T --> F[Refresh the facts of every product that uses it]
  T --> C[Check published products again]
  T --> E[Write an audit event]
  F --> S[Customers see it on the next request]
```

If one step fails, nothing is saved.

## Files

| Part | Location |
| --- | --- |
| Models | `server/src/models/`: `meal-kit`, `recipe`, `ingredient`, `category`, `add-on`, `media-asset`, `audit-event` |
| Public reading and quotes | `server/src/services/catalog.js`, `catalog-search.js`, `pricing.js`, `portions.js` |
| Editing products | `server/src/services/admin-products.js`, `publication.js` |
| Editing the other records | `server/src/services/admin-records.js` |
| Search copy | `server/src/services/catalog-facts.js` |
| Pictures | `server/src/services/media.js` |
| Admin pages | `src/pages/admin/`, with shared parts in `src/components/admin/` |

## Publishing

`publication.js` builds one checklist. The API uses it to allow or refuse publishing, and the product form shows the same list.

| Needed to publish | Optional, but customers see that it is missing |
| --- | --- |
| Name and description | Short description |
| An active category | Diet type |
| A main picture with a description | Reviewed allergen list |
| An active recipe with active ingredients and steps | Nutrition |
| An active serving size, all with a price above zero | Storage instructions |
| Every add-on fits at least one active serving size | Inactive add-ons are hidden |

States: `draft` → `published` → `draft` or `archived`. An archived product is restored as a draft.

A change that would make a published product incomplete is refused. Unpublish the product first, or complete it.

## Records that depend on each other

| Change | Refused while |
| --- | --- |
| Deactivate or archive a category | It is the only active category of a published product |
| Archive a recipe | A published product uses it |
| Archive an ingredient | A published product uses it through its recipe |
| Give an ingredient another base unit | A recipe or add-on already measures it |
| Add an allergen to an ingredient | A recipe with it claims the opposite, such as "dairy-free" |

The refusal names the records that stand in the way. An add-on can always be archived: customers then no longer see it, and the product stays on sale without it.

## Two people editing at the same time

Every edit sends the `version` it started from. If someone else saved first, the API answers `409 CATALOGUE_CHANGED` and changes nothing. The form keeps the typed text and offers to load the latest version with those changes on top.

## Admin pages

| Page | What it does |
| --- | --- |
| `/admin/products` | Search, filter by status and category, publish, unpublish, archive, restore |
| `/admin/products/new`, `/admin/products/:id/edit` | Basics, pictures, recipe, sizes and prices, add-ons, diet and nutrition, publishing |
| `/admin/products/:id/preview` | The product page as customers would see the saved version |
| `/admin/categories` | Edit, set the order, deactivate, archive |
| `/admin/recipes` | Ingredients with amounts, steps in order, times, nutrition, allergens |
| `/admin/ingredients`, `/admin/add-ons` | Edit, archive, see where each one is used |
| `/admin/reviews` | Publish or reject customer reviews |
| `/admin/inventory`, `/admin/suppliers` | [Ingredient stock](33-SUPPLIER-AND-STOCK-OPERATIONS.md) |

The forms check input before sending, show the API's messages next to the fields, block a second click while saving, and warn before unsaved text is lost. They say "Saved" only after the API confirms it.

## Security

- Every `/admin` route needs the `ADMIN` role. Customers and delivery agents get `403`.
- Unknown fields are refused, so a request cannot set the status, stock, rating, or author.
- Public replies never contain drafts, record versions, internal notes, or names of staff.
- Each change writes an audit event with the person, record, action, and names of the changed fields.
- Admin replies are sent with `no-store`.
