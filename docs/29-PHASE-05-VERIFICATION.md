# 29. Phase 5 verification

Checked on 29 December 2026 on Windows 11 with Node 20.20.2, Google Chrome, and MongoDB 8.3. Every database was a temporary local replica set with test data.

## Automated checks

These cover Phases 1 to 5.

| Check | Command | Status | Result |
| --- | --- | --- | --- |
| Lint | `npm run lint` | PASS | 0 errors, 5 known Fast Refresh warnings |
| Frontend unit tests | `npm test` | PASS | 32 of 32 |
| API tests | `npm run test:server` | PASS | 150 of 150, 0 skipped |
| Browser tests | `npm run test:e2e` | PASS | 66 of 66 in the final run |
| Production build | `npm run build` | PASS | Customer script 687.38 kB (210.64 kB compressed), with a warning above 500 kB (ISSUE-28). Admin script 88.60 kB, loaded only for administrators |
| Production package advisories | `npm audit --omit=dev` | PASS | 0 in both packages |
| Development tool advisories | `npm audit` | FAIL | 13 in the root package: 2 critical, 7 high, 2 moderate, 2 low (ISSUE-19) |

The four complete runs before it had one or two failures each. In two runs, a test shared data with another test or read a list too early, and those tests were corrected. In one, a real flaw showed up and was fixed (ISSUE-61). In one, the computer's network connection changed while a page was loading (`ERR_NETWORK_CHANGED`).

## Phase 5 requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Search in names, categories, recipes, and ingredients, in a fixed order | PASS | `catalogue-search.integration.test.js` |
| Small spelling mistakes, always reported to the visitor | PASS | `catalogue-rules.test.js`, `catalogue-search.integration.test.js`, browser test |
| Suggestions with keyboard control, delay, and no outdated answers | PASS | Browser tests |
| Recent searches on the device, removable | PASS | Browser test |
| All filters, combined with AND between groups and OR inside | PASS | `catalogue-search.integration.test.js`, browser test |
| Serving size and price hold for the same size | PASS | `catalogue-search.integration.test.js` |
| Unknown allergens never count as "free from" | PASS | `catalogue-search.integration.test.js`, browser test |
| Filter counts from the database | PASS | `catalogue-search.integration.test.js` |
| Sorting and pages without repeats, with limits | PASS | `catalogue-search.integration.test.js`, browser test |
| Address keeps search, filters, sorting, and page | PASS | `catalogue-filters.test.js`, browser tests |
| Product page: sizes, extras, amounts, nutrition, gallery | PASS | `product-selection.test.js`, browser tests |
| Price confirmed by the API, and client prices refused | PASS | `catalogue-search.integration.test.js`, browser test |
| Changed price must be accepted first | PASS | Browser test |
| Guest cart keeps size and extras as separate lines | PASS | `commerce.integration.test.js`, browser tests |
| Related meals with a true reason | PASS | `catalogue-search.integration.test.js`, browser test |
| Request limits for suggestions and quotes. Special characters are plain text | PASS | `catalogue-search.integration.test.js` |
| Pages at 390, 768, and 1366 px without sideways scrolling | PASS | Browser tests, and screenshots reviewed by eye |

## Browser journeys

| Journey | Status |
| --- | --- |
| Suggestion to product page with the keyboard | PASS |
| Combined filters, refresh, and Back | PASS |
| Phone filter drawer, with focus returned | PASS |
| Size, extras, and kits give one price that the API confirms | PASS |
| Different selections stay separate after a refresh | PASS |
| A price changed by an administrator must be accepted | PASS |
| An unpublished meal cannot be added | PASS |
| Fast typing shows only the last answer | PASS |
| Related meals never include the meal itself | PASS |

## Measured speed

Measured with `npm --prefix server run measure:catalogue` on the development computer: 3,000 generated products, 2,700 of them published. Each time includes totals and filter counts, without network time.

| Request | Typical (ms) | Slowest 5% (ms) |
| --- | --- | --- |
| First page | 203 | 292 |
| Page 50 | 168 | 213 |
| One category | 160 | 278 |
| Search "paneer" | 65 | 86 |
| Search "butter chicken" | 47 | 68 |
| Search "chiken", with correction | 170 | 209 |
| Four filters together | 34 | 44 |
| One allergen left out | 140 | 186 |
| Lowest price first | 172 | 189 |
| Newest first | 228 | 314 |
| Quickest first | 180 | 352 |
| Suggestions | 27 | 39 |
| Related meals | 70 | 153 |

Before the search copy was made smaller, "paneer" took 503 ms and "butter chicken" 546 ms (typical).

- The default, newest, and quickest orders read 12 documents for a page of 12. Search uses the word index.
- Lowest price first reads every match and sorts in memory (ISSUE-56).

These numbers compare queries with each other. They do not show how a hosted system behaves with real traffic. No load test was done.

## Defects found while checking

All except ISSUE-56 are fixed. See ISSUE-52 to ISSUE-56, ISSUE-59, and ISSUE-61 in the [issue register](06-ISSUE-REGISTER.md).

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| Live website | NOT RUN | It still runs the older version, and nothing was deployed |
| MongoDB Atlas | BLOCKED | No connection string |
| Documented replies compared with real replies | PASS for 92 of 108 operations | 16 are not covered by this comparison (ISSUE-41) |
| Safari, Firefox, and physical phones | NOT RUN | Only Chrome was used |
| Screen readers | NOT RUN | Only names, focus, and keyboard use were tested |
| Load test | NOT RUN | Planned for phase 17 |

## Limitations

- Spelling correction needs the right first letter and works only when a word matches nothing.
- Synonyms are a short list written by hand.
- Demo meals have no diet type or reviewed allergens, so diet and allergen filters skip them until the business adds verified data (ISSUE-57).
- There are no "most popular" sorting and no personal recommendations, because no real data supports them.
- Ingredient swaps are not offered. They need swaps approved by the business.
