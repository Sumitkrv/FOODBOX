# 26. Filtering and pagination

## The address holds every choice

`/meal-kits?q=paneer&diet=vegetarian&maxPrice=300&sort=price_asc&page=2`

A page can be refreshed, shared, and reached with Back. `src/lib/catalogue-filters.js` reads and writes the address. The same choices always give the same address, and values that mean nothing are dropped.

## Filters

Within a group, **any** chosen value may match. Between groups, **all** must match.

| Address | API | Rule |
| --- | --- | --- |
| `category` | `category` | Address name of a category. Repeat it for several |
| `diet` | `diet` | `vegetarian`, `egg`, `non-vegetarian` |
| `preference` | `preference` | `vegan`, `high-protein`, `low-carb`, `gluten-free`, `dairy-free` |
| `excludeAllergen` | `excludeAllergen` | Leaves out meals with this allergen **and** meals without a reviewed allergen list |
| `maxCookingMinutes` | `maxCookingMinutes` | Cooking time from the recipe, without preparation |
| `servings`, `spice`, `difficulty` | Same | 1 to 20, 1 to 5, `easy` to `hard` |
| `minPrice`, `maxPrice` in rupees | `minPriceMinor`, `maxPriceMinor` in paise | Compared with a serving size, not with an average |
| `minRating` | `minRating` | Average of published customer reviews |
| `available`, `featured` | Same | `true` |

- Serving size, price, and availability must hold for **the same** serving size. A meal with a cheap small box does not match "4 servings under ₹300".
- Diet and preference come from the recipe and are never guessed. A meal without this information does not match.
- The allergen filter is a help for choosing, not a safety promise. The page says so next to the filter.

## Counts

Each choice shows how many meals it gives together with the other active groups. The numbers come from the database with every search. A choice that would find nothing is disabled, and a group without any result is hidden.

## Sorting

| Value | Order |
| --- | --- |
| None | Best match while searching, otherwise featured first and then the position set by the team |
| `price_asc`, `price_desc` | Cheapest matching serving size |
| `cooking_time` | Shortest cooking time |
| `newest` | Date of publication |
| `rating` | Average rating, then number of reviews |

The API accepts only these names, never a field name. Each order ends with the address name, which is unique, so a meal never appears on two pages.

## Pages

| Setting | Value |
| --- | --- |
| Meals per page on the website | 12 |
| `limit` in the API | 1 to 48, default 12 |
| `page` in the API | 1 to 10,000 |

The reply gives `total`, `totalPages`, `hasNext`, and `hasPrevious`. If a shared address points past the last page, the website shows the last one.

Page numbers were chosen over endless scrolling because they work with Back, with a keyboard, and with a shared link. The cost is that a far page skips more records. That is acceptable for a menu of a few thousand meals.
