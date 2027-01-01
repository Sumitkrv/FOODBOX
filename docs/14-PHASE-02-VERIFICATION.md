# 14. Phase 2 verification

Checked on 29 December 2026 on Windows 11 with Node 20.20.2, npm 10.8.2, Google Chrome, and MongoDB 8.3. Every database was a temporary local replica set. No existing, Atlas, or production database was used.

## Automated checks

| Check | Command | Status | Result |
| --- | --- | --- | --- |
| Lint | `npm run lint` | PASS | 0 errors, 5 known Fast Refresh warnings |
| Frontend unit tests | `npm test` | PASS | 9 of 9 |
| API tests | `npm run test:server` | PASS | 67 of 67, 0 skipped |
| Browser tests | `npm run test:e2e` | PASS | 22 of 22 |
| Production build | `npm run build` | PASS | Script 588.29 kB, with a warning above 500 kB (ISSUE-28) |
| Production package advisories | `npm audit --omit=dev` | PASS | 0 in both packages |
| Development tool advisories | `npm audit` | FAIL | 13 in the root package: 2 critical, 7 high, 2 moderate, 2 low (ISSUE-19) |

## Phase 2 requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Invalid settings stop startup without printing values | PASS | `env.test.js`, and a manual start in production mode |
| Database retries, lost connection, and reconnection | PASS | `lifecycle.integration.test.js` |
| Clean shutdown | PASS | `lifecycle.integration.test.js`. On Windows the test raises the signal inside the process |
| Health routes and reply format | PASS | `foundation.test.js`, `contract.integration.test.js` |
| Central errors with request IDs | PASS | `foundation.test.js`, `api.test.js` |
| Input checks, CORS, rate limits, and security headers | PASS | `foundation.test.js`, `api.test.js` |
| Passwords, tokens, and contact details hidden in logs | PASS | `foundation.test.js` |
| User, category, ingredient, meal kit, and add-on models | PASS | `models.test.js`, `foundation.test.js`, `mongo.integration.test.js` |
| Demo data can be added twice without duplicates | PASS | `mongo.integration.test.js`, and a manual run |
| Demo data refuses to run in production | PASS | `foundation.test.js` |
| API reference works, and is off in production | PASS | Browser test, and a manual start in production mode |
| Documented replies match real replies | PASS for 58 of 79 operations | 21 are not covered yet (ISSUE-41) |
| Website reaches the API through the proxy | PASS | Browser check in a fresh copy |

## Setup instructions

The [README](../README.md#setup-on-windows) steps were followed in a fresh copy of the project, on ports 4100 and 5174 because others were in use.

| Step | Status |
| --- | --- |
| Install both packages | PASS |
| Set up the local replica set, twice | PASS |
| Create indexes | PASS |
| Add demo products: 8 categories, 37 ingredients, 3 add-ons, 9 kits. Second run added none | PASS |
| Create the first administrator and sign in | PASS |
| `npm run dev:all`, menu, and API through the website address | PASS |
| `npm run start:server` with missing settings is refused | PASS |
| API in production mode, with placeholder settings | PASS |
| `git clone` of this version | NOT RUN. These changes are not on GitHub yet |

## Defects found while checking

All are fixed.

- A failed first database connection could crash the process with a second, late error.
- The demo data command failed on ingredients that had no display unit.
- The test runner counted a helper file as a passing test. The earlier total of 68 was really 67.

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| MongoDB Atlas | BLOCKED | No connection string |
| Real email delivery | BLOCKED | No SMTP account |
| Cloudinary uploads | BLOCKED | No account |
| API hosting and `/api` routing on Vercel | BLOCKED | No host chosen (ISSUE-11) |
| Node 22 and 24 | NOT RUN | Only Node 20 is installed, and it is no longer supported (ISSUE-39) |
| Load and performance | NOT RUN | Planned for phase 16 |
| Safari, Firefox, and physical phones | NOT RUN | Only Chrome was used |

## Differences from the Phase 2 brief

The existing backend already had working conventions, so these were kept. The reasons are in the [backend architecture](09-BACKEND-ARCHITECTURE.md) and [environment settings](11-ENVIRONMENT-CONFIGURATION.md).

- `APP_ORIGIN` and `CORS_ORIGINS` replace `CLIENT_ORIGIN`, and the API version is fixed at `v1`.
- The default port is 4000, and the default limit is 120 requests per minute.
- Tests use the Node test runner with real HTTP requests instead of Vitest and Supertest.
- Accounts, carts, and orders existed before this phase. They were kept, and no new features were added to them.
