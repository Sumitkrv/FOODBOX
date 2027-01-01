# 24. Phase 4 verification

Checked on 29 December 2026 on Windows 11 with Node 20.20.2, Google Chrome, and MongoDB 8.3. Phases 4 and 5 were tested together, so the totals of the automated checks are in [29](29-PHASE-05-VERIFICATION.md#automated-checks). Every database was a temporary local replica set. No existing database and no Cloudinary account was used.

## Phase 4 requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Categories: create, edit, order, deactivate, archive | PASS | `catalogue-admin.integration.test.js`, browser test |
| Ingredients: units, allergens, archive rules | PASS | `catalogue-admin.integration.test.js`, browser test |
| Recipes: amounts, unit conversion, step order, revisions, claims checked against allergens | PASS | `catalogue-admin.integration.test.js`, `catalogue-rules.test.js`, browser test |
| Serving sizes with their own price and a stable ID | PASS | `catalogue-admin.integration.test.js`, `mongo.integration.test.js`, browser test |
| Add-ons with one price, quantities, and allowed sizes | PASS | `catalogue-rules.test.js`, `catalogue-search.integration.test.js`, browser test |
| Prices in whole paise. Fractions and negative values are refused | PASS | `catalogue-rules.test.js`, `catalogue-admin.integration.test.js` |
| Draft, publish, unpublish, archive, restore, and the checklist | PASS | `catalogue-admin.integration.test.js`, browser tests |
| Records in use are protected | PASS | `catalogue-admin.integration.test.js`, browser test |
| Two people editing: the older version is refused, and typed text stays | PASS | `catalogue-admin.integration.test.js`, browser test |
| Customers, delivery agents, and visitors cannot use admin routes | PASS | `catalogue-admin`, `authorization.integration.test.js`, browser test |
| CSRF check on every change, and unknown fields refused | PASS | `catalogue-admin.integration.test.js` |
| Drafts and private fields never reach public replies | PASS | `catalogue-search.integration.test.js` |
| Pictures: checked by content, resized, location data removed, protected while in use | PASS | `media.test.js`, `catalogue-admin.integration.test.js`, browser test. All with a local stand-in |
| Audit record for each change, without the values | PASS | `catalogue-admin.integration.test.js` |
| Conversion of older catalogues | PASS | `catalogue-migration.integration.test.js` |
| Seed that never changes existing records | PASS | `catalogue-migration`, `mongo.integration.test.js` |
| Orders keep their own copy | PASS | `catalogue-admin`, `commerce.integration.test.js` |
| Admin pages at 390, 768, and 1366 px | PASS | Browser tests, and screenshots reviewed by eye |

## Browser journeys

| Journey | Status |
| --- | --- |
| Category, ingredient, recipe, add-on, and product are created in the browser | PASS |
| A draft is hidden from customers and appears after publishing | PASS |
| A new price reaches customers | PASS |
| Size and extras stay in a guest's cart after a refresh | PASS |
| An unpublished meal disappears | PASS |
| A customer cannot open product administration | PASS |
| Picture: upload, preview, save, and check | PASS, with a stand-in for Cloudinary |
| A recipe in use cannot be archived, and the page names the product | PASS |

## Conversion of older data

Tested with records in the old format, created for the test:

- The preview reported the work and wrote nothing.
- The conversion kept IDs, prices, stock, and dates, and saved a copy of the old records.
- Unclear nutrition and unknown allergens stayed unknown.
- A second run changed nothing.

**Not run on your own database.** Existing databases need the [two commands](23-CATALOGUE-MIGRATION-GUIDE.md) once. Until then, products from before Phase 4 stay hidden.

## Defects found while checking

All are fixed. See ISSUE-49 to ISSUE-51 and ISSUE-60 in the [issue register](06-ISSUE-REGISTER.md). Also fixed:

- A new category appeared first in the menu instead of last.
- After an ingredient change, a renewed allergen review was not saved.
- Admin pages had two main headings.

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| Upload to a real Cloudinary account | BLOCKED | No account details. Steps are in [22](22-MEDIA-UPLOAD-SETUP.md) |
| MongoDB Atlas | BLOCKED | No connection string |
| Conversion of the owner's database | NOT RUN | It changes real data, so the owner starts it |
| Correctness of recipes, nutrition, and allergens | NOT RUN | Only the business can confirm them |

## Limitations

- Stock is a count of finished kits. Ingredient stock is phase 6.
- Changes are recorded, but no page shows them yet (ISSUE-58).
- Text fields are plain text. There is no rich-text editor.
- Uploads are read into memory, up to 5 MiB each, before they are sent on.

## Differences from the Phase 4 brief

- Products stay in the existing `mealkits` collection, so carts and orders keep their references.
- Serving sizes stay inside the product, because they are never used without it.
- Tests use the Node test runner with real HTTP requests.
