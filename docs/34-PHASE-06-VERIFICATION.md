# 34. Phase 6 verification

Checked on 29 and 30 December 2026 on Windows 11 with Node 20.20.2, Google Chrome, and MongoDB 8.3. Every database was a temporary local one with test data. No real stock, supplier, or customer data was used.

## Automated checks

These cover Phases 1 to 6.

| Check | Command | Status | Result |
| --- | --- | --- | --- |
| Lint | `npm run lint` | PASS | 0 errors, 5 known Fast Refresh warnings |
| Frontend unit tests | `npm test` | PASS | 39 of 39 |
| API tests | `npm run test:server` | PASS | 206 of 206, 0 skipped. Run file by file in groups |
| Browser tests | `npm run test:e2e` | PASS | 76 of 76 in the final run |
| Production build | `npm run build` | PASS | Customer script 688.03 kB (210.84 kB compressed), with a warning above 500 kB (ISSUE-28). Admin script 131.50 kB, loaded only for administrators |
| Production package advisories | `npm audit --omit=dev` | PASS | 0 in both packages |
| Development tool advisories | `npm audit` | FAIL | 13 in the root package: 2 critical, 7 high, 2 moderate, 2 low (ISSUE-19) |

No package was added in this phase.

The browser suite needed several complete runs. The first one passed with 74 of 74. Later runs, with two more tests, had failures, and each one was traced:

| Failure | Cause | Result |
| --- | --- | --- |
| Session renewal with two tabs | A real defect since Phase 3 (ISSUE-66) | Fixed in the website. The new test failed 3 of 3 times before the fix and passed 14 of 14 afterwards |
| Three tests with a wrong assumption about timing: new category, receiving stock, fast typing | The tests, not the product | Tests corrected |
| Three account tests in one run | The computer went to sleep and lost the database connection | Run repeated |

## Requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Exact quantities without floating-point errors | PASS | `inventory-rules.test.js` |
| Receiving saves the batch, movement, and audit event together | PASS | `inventory.integration.test.js`, browser test |
| Earliest expiry first, across several batches | PASS | `inventory-rules.test.js`, `inventory.integration.test.js` |
| Expired, blocked, undated, and too short-lived batches are never used | PASS | `inventory.integration.test.js` |
| A shortage of one ingredient reserves nothing | PASS | `inventory.integration.test.js` |
| The ledger cannot be changed through the application | PASS | `inventory.integration.test.js` |
| Hold, commit, release, expire, and consume, each once | PASS | `inventory.integration.test.js` |
| Quarantine ends holds and stops packing. An administrator can choose other stock | PASS | `inventory.integration.test.js`, browser test |
| Order placed, packed, and cancelled before and after packing | PASS | `commerce.integration.test.js` |
| Availability for size, extras, and number of kits, without warehouse data | PASS | `inventory.integration.test.js`, browser test |
| Alerts open once, follow the stock, and close | PASS | `inventory.integration.test.js`, browser test |
| Waste with reason and cost. Unknown cost stays unknown | PASS | `inventory-rules.test.js`, `inventory.integration.test.js` |
| Only administrators reach inventory and suppliers | PASS | `inventory.integration.test.js`, browser test |
| Lost replies do not count a delivery twice | PASS | `inventory.integration.test.js`, browser test |
| The check finds a changed balance and repairs nothing | PASS | `inventory.integration.test.js`, and the command by hand |
| No stock change without transactions | PASS | `inventory-topology.integration.test.js`, with a real standalone server |
| Upgrade and sample stock can be repeated | PASS | `inventory.integration.test.js`, and the commands by hand |
| Admin pages at 390, 768, and 1366 px without sideways scrolling of the page | PASS | Browser tests, and screenshots reviewed by eye |

## Concurrency

All requests ran against a real replica set with one member.

| Test | Result |
| --- | --- |
| Two requests for 700 g of 1,000 g, at the same time, 10 rounds | One succeeded and one was refused in every round. Final balance: 1,000 g on hand, 700 g reserved, one movement |
| 30 requests at the same time, over several ingredients and batches | 12 reserved, exactly what the stock allows. 18 refused with `STOCK_UNAVAILABLE`. 5 to 11 seconds in several runs |
| Error after two batches were already changed | Everything rolled back |
| The same operation sent several times at once | One reservation |
| Release and consumption at the same time | One wins, and the balances stay correct |
| Several expiry jobs at once, and a job that stopped halfway | Each hold ended once |
| Reservations, corrections, and quarantine mixed | The consistency check found no difference |

After each group, the consistency check compared all balances with the ledger and the reservations.

## Measured speed

Measured with `npm --prefix server run measure:catalogue`: 3,000 generated products, 6,000 batches, and 30,000 movements, 6 runs each, without network time.

**The computer was about three times slower than during Phase 5.** The same price sort without stock took 612 ms now and 172 ms then. Compare the numbers below with each other, not with [document 29](29-PHASE-05-VERIFICATION.md#measured-speed).

| Request | Typical (ms) | Slowest 5% (ms) |
| --- | --- | --- |
| First page | 567 | 680 |
| Search "paneer" | 260 | 283 |
| Four filters together | 76 | 85 |
| Lowest price first, with stock | 891 | 977 |
| Lowest price first, without stock | 612 | 739 |
| Only meals that can be ordered | 551 | 557 |
| Related meals | 321 | 413 |
| Stock of all products, not cached | 543 | 652 |
| Usable batches for 8 ingredients | 23 | 25 |
| Batches of one ingredient | 12 | 13 |
| Movements of one ingredient | 17 | 18 |
| Ingredient stock table | 291 | 314 |
| Inventory totals | 317 | 385 |

- Choosing batches uses the index `allocation_order`. Overdue holds use the index on state and expiry. Lists of batches and movements read only the 25 records of a page.
- Sorting by price takes about half as long again when stock is included (ISSUE-56).

These numbers do not show how a hosted system behaves with real traffic. No load test was done.

## Defects found while checking

ISSUE-62, ISSUE-63, and ISSUE-66 are fixed. See the [issue register](06-ISSUE-REGISTER.md).

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| MongoDB Atlas | BLOCKED | No connection string |
| Replica set with several members, and a change of the primary | NOT RUN | Only one local member |
| Live website | NOT RUN | It still runs the older version, and nothing was deployed |
| Documented replies compared with real replies | PASS for 112 of 128 operations | 16 are not covered by this comparison (ISSUE-41). All inventory operations are |
| Real stock, suppliers, and expiry dates | BLOCKED | The business has not supplied them |
| Safari, Firefox, physical phones, screen readers | NOT RUN | Only Chrome was used |
| Load test | NOT RUN | Planned for phase 17 |

## Limitations

- After the update, no meal can be ordered until its ingredients are received (ISSUE-64).
- The three demo extras have no ingredient list, so they cannot be ordered until someone adds one.
- One kitchen. There are no transfers, purchase orders, or barcode scanning.
- Ingredients are not replaced by others automatically.
- With several API processes, menu lists can be up to five seconds behind (ISSUE-65).
- Alerts appear in Admin only. No email is sent.
- Timed holds are built and tested, but no customer flow uses them before online payment in Phase 10.
