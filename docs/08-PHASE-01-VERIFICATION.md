# 08. Phase 1 verification

Checked on 29 December 2026 on Windows 11 with Node 20.20.2 and Google Chrome. The API tests used MongoDB 8.3 as a temporary local replica set. No production or existing database was used.

## Results

| Check | Before Phase 1 | After Phase 1 |
| --- | --- | --- |
| Lint | 308 errors, 5 warnings | 0 errors, 5 warnings |
| Frontend unit tests | None existed | 5 of 5 passed |
| API tests | 45 of 45 passed | 46 of 46 passed, 0 skipped |
| Browser tests | None existed | 21 of 21 passed |
| Production build | Passed, script 590.92 kB | Passed, script 588.01 kB |
| Production package advisories | 2 (React Router) | 0 |
| Development tool advisories | 13 | 13 (ISSUE-19) |

The build still warns about a script larger than 500 kB (ISSUE-28). The 5 lint warnings are about React Fast Refresh and do not affect customers.

## What the browser tests cover

They run the production build against the real API and database.

- The ten issues from the brief, apart from the tab mix-up in ISSUE-06, which was not reproduced.
- A full cash-on-delivery order, from choosing servings to the order page.
- Every route at 1366, 768, and 390 px: no console errors from the app, sideways scrolling, unnamed buttons, placeholder links, or known false claims.
- The message shown when the API cannot be reached.

The first run had 4 failures. They exposed two real defects, the shared sign-in limit (ISSUE-12) and cart focus (ISSUE-15). A later look at screenshots found two that the tests had missed: the clipped price (ISSUE-26) and invisible page titles (ISSUE-27). All four now have tests.

## Not verified

- **The live site** only had its homepage response checked. Issues were reproduced on a local copy of the same commit.
- **Vercel routing**, MongoDB Atlas, real email delivery, and Cloudinary uploads. No accounts were available.
- Safari, Firefox, and physical phones.
- Screen readers. Only names, keyboard use, and focus were checked.
- Load and performance under traffic.
- Nutrition, allergen, and recipe accuracy.

## Run the checks again

See the [testing guide](13-TESTING-GUIDE.md).
