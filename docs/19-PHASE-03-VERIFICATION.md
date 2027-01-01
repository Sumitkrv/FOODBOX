# 19. Phase 3 verification

Checked on 29 December 2026 on Windows 11 with Node 20.20.2, Google Chrome, and MongoDB 8.3. Every database was a temporary local replica set. No real customer, email inbox, or Google account was used.

## Automated checks

| Check | Command | Status | Result |
| --- | --- | --- | --- |
| Lint | `npm run lint` | PASS | 0 errors, 5 known Fast Refresh warnings |
| Frontend unit tests | `npm test` | PASS | 11 of 11 |
| API tests | `npm run test:server` | PASS | 104 of 104, 0 skipped |
| Browser tests | `npm run test:e2e` | PASS, in two runs | 34 of 36 in the full run. The other two ran out of time on a busy computer and passed when run again |
| Production build | `npm run build` | PASS | Script 600.71 kB, with a warning above 500 kB (ISSUE-28) |
| Production package advisories | `npm audit --omit=dev` | PASS | 0 in both packages |
| Development tool advisories | `npm audit` | FAIL | 13 in the root package: 2 critical, 7 high, 2 moderate, 2 low (ISSUE-19) |

After the full browser run, its time limits were raised and it was set to use three browsers at once.

## Phase 3 requirements

| Requirement | Status | Evidence |
| --- | --- | --- |
| Registration, with the same reply for a new and a used address | PASS | `auth.integration.test.js`, browser test |
| Email verification: single use, expiry, resend, another browser | PASS | `auth.integration.test.js`, browser tests |
| Sign-in, sign-out, and "Keep me signed in" | PASS | `auth.integration.test.js`, browser tests |
| Argon2id passwords, and upgrade of older hashes | PASS | `passwords.test.js`, `auth.integration.test.js` |
| Password reset and change end other sessions | PASS | `auth.integration.test.js`, browser test |
| Token renewal, two tabs together, and replay of an old token | PASS | `auth.integration.test.js`, browser test |
| Device list, and sign-out of one or all devices | PASS | `auth.integration.test.js`, browser test |
| CSRF checks and cookie settings | PASS | `auth.integration.test.js`, `api.test.js` |
| Limits on repeated attempts | PASS | `auth.integration.test.js` |
| Customer, admin, and delivery-agent roles on every private route | PASS | `authorization.integration.test.js`, browser test |
| A customer cannot read or change another customer's records | PASS | `authorization.integration.test.js`, `commerce.integration.test.js` |
| Google sign-in rules, with a local stand-in for Google | PASS | `google.integration.test.js`, browser test |
| Security events without email addresses, tokens, or raw IP addresses | PASS | `auth.integration.test.js` |
| Private pages return visitors to where they were going | PASS | `return-path.test.js`, browser test |
| Account pages at 390, 768, and 1366 px | PASS | Browser tests, and screenshots reviewed by eye |

## Scripts checked by hand

| Script | Status | What was checked |
| --- | --- | --- |
| `create-staff.js` | PASS | It refused to run without a terminal, for a customer role, with the wrong database name, and with short or mismatched passwords. It created one administrator, never showed the password, and refused a second run |
| `migrate-accounts.js` | PASS | Preview changed nothing, `--apply` updated old records, and a repeat changed nothing |

## Defects found while checking

All are fixed. See ISSUE-42 to ISSUE-48 in the [issue register](06-ISSUE-REGISTER.md).

- Two tabs that renewed a session together could sign the customer out.
- Menu text was almost invisible over pages with a dark top.
- The list of devices disappeared for a moment while it reloaded.

## Not verified

| Item | Status | Reason |
| --- | --- | --- |
| Sign-in with a real Google account | BLOCKED | No Google client credentials |
| Real email delivery | BLOCKED | No SMTP account |
| MongoDB Atlas | BLOCKED | No connection string |
| Cookies and `/api` routing on the live website | BLOCKED | No API host chosen (ISSUE-11) |
| Documented replies compared with real replies | PASS for 65 of 86 operations | 21 are not covered yet (ISSUE-41) |
| Safari, Firefox, and physical phones | NOT RUN | Only Chrome was used |
| External security review | NOT RUN | Planned for phase 17 |

## Differences from the Phase 3 brief

- Setting names already in use were kept: `AUTH_SECRET`, `ACCESS_TOKEN_TTL_SECONDS`, `APP_ORIGIN`, and `SMTP_PASSWORD`.
- Tests use the Node test runner with real HTTP requests instead of Vitest and Supertest.
- The security page is `/dashboard/security`.
- Only a verified account can sign in, so no route needs a separate check for a verified email address.
- Sessions end after 7 or 30 days. They have no shorter limit for inactivity.
- Administrators have no second factor yet (ISSUE-46). Decide this before release.
- A customer cannot unlink Google yet. That is planned for phase 12.
