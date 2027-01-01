# 28. Customer catalogue experience

## Menu page

| Screen | Layout |
| --- | --- |
| From 1024 px | Filters at the side, three columns of cards |
| Below 1024 px | A Filters button with the number of active choices opens a drawer |

In the drawer, choices are collected and applied together with "Show 7 meals". Closing it without applying changes nothing. On wide screens, each choice applies at once.

Active choices appear above the results and can be removed one by one or all together.

## States

| State | What the customer sees |
| --- | --- |
| Loading | Placeholder cards. While a filter reloads, the old results stay visible |
| Nothing found | A message, and a button to clear the filters |
| Error | The message from the API and **Try again**. Never sample products |
| Meal not found | A page with a link to the menu |
| No picture | A neutral placeholder |
| Ingredients short | The page says what to change: the size, the extras, or the number of kits. The button is off |
| Stock not known or not readable | "Not confirmed". The page never claims that it is in stock |

## Cards

A card shows the picture, category, times, diet, serving sizes, and the price of one named serving size. If a meal has several sizes, the button says **Choose size** and opens the product page. A size is never chosen silently. A rating appears only when published reviews exist.

## Product page

Breadcrumbs, pictures, facts, selection, ingredients, steps, nutrition, allergens, storage, related meals, and reviews. When the main button is out of sight, a bar at the bottom keeps the price and the button within reach.

- **Allergens:** three clear cases: listed, reviewed with none found, or not confirmed yet.
- **Nutrition:** per serving, per kit, and with extras. Missing values read "Not listed".
- **Pictures:** thumbnails, arrow keys, swiping, and a large view.

## Accessibility

| Topic | Behaviour |
| --- | --- |
| Keyboard | Every control can be reached and used. Escape closes suggestions, the drawer, the cart, and the large picture |
| Focus | Stays inside an open drawer or dialog and returns to the control that opened it. After a page change, it moves to the results |
| Announcements | Number of results, price checks, removed extras, and errors |
| Touch | Main controls are at least 44 px high |
| Motion | Animations are reduced when the system asks for it |
| Names | Prices, quantities, and icon buttons have full names for screen readers |

These points were checked with automated browser tests and by eye in Chrome. No test with a screen reader or with people who depend on one has been done.

## Words the page does not use

It does not say "bestseller", "popular", "selling fast", "allergen-free", "safe", or "healthy choice", because nothing in the data supports these claims.
