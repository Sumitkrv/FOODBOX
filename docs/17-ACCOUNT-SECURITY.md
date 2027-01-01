# 17. Account security

## Passwords

- 8 to 128 characters. Every character is allowed, including spaces and other languages. There are no rules about digits or symbols, and pasting works.
- Refused: repeated or sequential characters, the person's name or email, and very common patterns.
- With `PASSWORD_BREACH_CHECK=on`, new passwords are also checked against [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords). Only the first five characters of a SHA-1 hash are sent. If the service does not answer, the password is accepted and a warning is logged. It is off by default, because it contacts an outside service.
- Stored with Argon2id: 19 MiB of memory, 2 passes, and a random salt. The cost can be raised, not lowered.
- Older bcrypt passwords still work and are upgraded at the next sign-in.
- An unknown email does the same hashing work as a wrong password, so the time does not reveal which it was.

## Password recovery

```mermaid
flowchart LR
  A[Forgot password] --> B[Same answer for any email]
  B --> C[Email with a link: once, 30 minutes]
  C --> D[Choose a new password]
  D --> E[Every session ends]
  E --> F[Email: your password was changed]
```

A new link replaces the previous one. Links can be requested once per minute and six times per hour for each account.

Changing the password while signed in needs the current one, and also ends every session.

## Signed-in devices

Account Security lists each session with its browser, system, sign-in time, and last activity. The owner can end one or all of them. IP addresses and locations are not shown, because they are not stored.

"Last activity" is updated when a session renews, so it can be up to 15 minutes old.

## CSRF

Every change needs an `Origin` from the allowed list and an `X-CSRF-Token` from `GET /auth/csrf`. The token is tied to the session, so it stops working after sign-in, renewal, and sign-out. The website fetches a new one and tries once more.

## Limits

| Action | Per IP address, in 15 minutes | Per account |
| --- | --- | --- |
| Register | 20 | 6 emails per hour, shared by all email requests |
| Sign in | 30 | 10 in 15 minutes from one address, 100 from all addresses |
| Verification or reset email | 20 | 6 emails per hour |
| Verify | 30 | None |
| Reset password | 20 | None |
| Change password | 20 | 8 in 15 minutes |
| Renew session | 120 | None |
| Google sign-in | 30 | None |
| Coupon codes that cannot be used | 15 | None |

Account limits are stored in MongoDB and work across several API copies. Address limits are counted in each process (ISSUE-25). A successful sign-in clears its own count. The lower limit per address means that an attacker cannot easily lock the owner out.

## Security events

The API writes one log line and one database record for each of these:

`ACCOUNT_REGISTERED`, `EMAIL_VERIFIED`, `LOGIN_SUCCEEDED`, `LOGIN_FAILED`, `LOGGED_OUT`, `PASSWORD_RESET_REQUESTED`, `PASSWORD_CHANGED`, `SESSION_REVOKED`, `ALL_SESSIONS_REVOKED`, `REFRESH_TOKEN_REUSED`, `GOOGLE_LINKED`, `GOOGLE_LOGIN_FAILED`, `PROFILE_UPDATED`, `ACCOUNT_PROVISIONED`, `ACCESS_DENIED`, `COUPON_GUESSING`

They hold the user ID, request ID, a short reason, and a keyed digest of the IP address. They never hold passwords, tokens, email addresses, or raw IP addresses. Records are deleted after 90 days (`SECURITY_EVENT_RETENTION_DAYS`). A page to view them is planned for Phase 14.

## Addresses and checkout

- Addresses and checkouts are read and changed only by their owner. The user's ID is part of every query.
- Addresses are never kept in browser storage and never logged. Only a PIN code is remembered there.
- A phone number is checked for its format, not for who owns it.
- The browser sends record IDs and versions, never amounts. Unknown fields are refused.
- Ended checkouts without an order, which contain an address, are deleted after 90 days.
- Delivery lookups and checkout preparation are rate limited.

## Known gaps

| Gap | Plan |
| --- | --- |
| No second factor, also not for administrators | Decide before release (ISSUE-46) |
| Sessions have no separate inactivity limit | They end after 7 or 30 days. Review in Phase 17 |
| No email or alert about a new device | Phase 15 |
| The email address cannot be changed, and Google cannot be unlinked | Phase 12 |
| No CAPTCHA | Review with real traffic in Phase 17 |
| No outside security review | Phase 17 |
