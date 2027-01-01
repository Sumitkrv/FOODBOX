# 25. Catalogue search architecture

Built in Phase 5. Search runs in MongoDB with ordinary indexes. It needs no search service and works the same on a local server and on Atlas.

## Why not another search method

| Option | Reason against it |
| --- | --- |
| MongoDB text index | It finds only whole words, so "pan" would not find paneer |
| Unanchored pattern (`/paneer/i`) | It reads every product on every search |
| Atlas Search | It works only on Atlas and could not be tested here |

**This is not full fuzzy search.** It corrects small typing mistakes in single words, as described below.

## What is searched

Each product keeps a list of lowercase words, written whenever it or one of its records changes:

| Source | Used for ranking as |
| --- | --- |
| Product name | Name words |
| Categories, recipe name, diet, preferences | Label words |
| Short description, ingredients, address name | Other words |

The long description is not searched.

## From typed text to results

```mermaid
flowchart TD
  T[Typed text] --> W[Words: lowercase, no accents, no fillers such as "kit"]
  W --> Q{Does any product have a word that starts with it?}
  Q -->|Yes| M[Match]
  Q -->|No| C[Closest known word, if one is near enough]
  C --> M
  M --> F[Filters]
  F --> R[Rank, page, and counts]
```

- **Every word must match.** "butter paneer" finds products with both words.
- **The start of a word is enough**, so results appear while typing.
- **Synonyms** are a short list of plain translations and spellings, such as chawal and rice, or palak and spinach. A similar dish is never a synonym.
- **Typing mistakes** are corrected only when nothing matches: one mistake in words of 4 to 7 letters, two in longer ones, none in shorter ones. The first letter must be right. Between equally close words, the one with the longer shared beginning wins, so "palk" finds palak and not pack. The reply lists the correction, and the page says so.
- Text is limited to 80 characters and 8 words. Only letters and digits reach the database, so a search can never become a pattern of its own.

## Ranking

| Match | Points |
| --- | --- |
| The whole name | 1,000 |
| The start of the name | 500 |
| Each word: whole word in the name / start of a word in the name | 40 / 30 |
| Each word: whole label word / start of a label word | 20 / 15 |
| Each word: only among the other words | 5 |

Equal scores are ordered by featured, position, and address name, so the order never varies. Sales, views, and "popularity" are not measured and not used.

## Suggestions

`GET /products/suggestions?q=` returns up to 5 meals and 3 categories, from 2 typed characters. The search box:

- waits 300 ms after the last key and never asks for empty text,
- cancels an older request and ignores its answer,
- follows the ARIA combobox pattern: arrow keys, Enter, and Escape,
- opens the meal, or the menu filtered by the category.

**Recent searches** stay in this browser only: the last 6, without text that looks like an email address or phone number. They can be removed one by one or all together. Damaged data is ignored.

## Related meals

Points for other published meals: shared category 4, same diet 2, each shared preference 1, same spice 1, similar cooking time 1. A vegetarian meal never leads to one marked with egg or meat. Each card gives the true reason, such as "Also in Paneer Kits". This is a fixed rule, not a personal recommendation.

## Indexes

| Index on `mealkits` | Used by |
| --- | --- |
| `status, facts.words` | Search and suggestions |
| `status, facts.categories` | Category pages |
| `status, featured, sortOrder, slug` | Recommended order |
| `status, facts.minutes, slug` | Quickest first |
| `status, publishedAt, slug` | Newest first |
| `slug`, `configurations.sku` | Unique addresses and variant IDs |
| `recipe`, `categories`, `addOns.addOn` | Finding the products that use a record |

Whether a meal can be ordered comes from the [ingredient stock](30-INVENTORY-ARCHITECTURE.md#what-customers-see), not from the product. Sorting by price has no index, because the price depends on the chosen filters. It is sorted in memory.

A query is stopped after 3 seconds. Measured times are in [34](34-PHASE-06-VERIFICATION.md#measured-speed). Measure again with `npm --prefix server run measure:catalogue`, which builds its own temporary database.
