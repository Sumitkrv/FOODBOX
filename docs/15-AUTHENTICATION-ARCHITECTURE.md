# 15. Authentication architecture

How people prove who they are. Permissions are in [16](16-AUTHORIZATION-AND-RBAC.md), password and account protection in [17](17-ACCOUNT-SECURITY.md), and Google and email setup in [18](18-OAUTH-AND-EMAIL-SETUP.md).

## Main files

| File in `server/src` | Responsibility |
| --- | --- |
| `routes/auth.js`, `controllers/auth.js` | Routes, limits, and cookies |
| `services/auth-accounts.js` | Registration, verification, reset, profile |
| `services/auth-sessions.js` | Starting, renewing, listing, and ending sessions |
| `services/google-identity.js` | Google's OpenID Connect protocol |
| `services/passwords.js` | Hashing and password rules |
| `middleware/auth.js` | Cookies, CSRF, sign-in, and role checks |
| `src/context/AuthProvider.jsx` (website) | The signed-in user for every page |

## Sign-in flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as MongoDB
  B->>A: GET /auth/csrf
  A-->>B: CSRF token and cookie
  B->>A: POST /auth/login
  A->>D: Check limits, account, and password
  A->>D: Create a session
  A-->>B: Access and refresh cookies
  B->>A: Any private request
  A->>D: Read the session and the user
  A-->>B: Data
  Note over B,A: After 15 minutes the access token expires
  B->>A: Private request
  A-->>B: 401
  B->>A: POST /auth/refresh
  A->>D: Replace the refresh token
  A-->>B: New cookies
  B->>A: The same request again
```

## Tokens and cookies

| Cookie | Content | Lifetime |
| --- | --- | --- |
| `foodbox-at` | Access token: a signed JWT | 15 minutes |
| `foodbox-rt` | Refresh token: 32 random bytes | 7 days, or 30 with "Keep me signed in" |
| `foodbox-csrf` | Random value behind the CSRF token | 30 days |
| `foodbox-signup` | Marks the browser that registered | 24 hours |
| `foodbox-google` | Signed state of a running Google sign-in | 10 minutes |

- All are HttpOnly and `SameSite=Lax`. In production they are also `Secure` and their names start with `__Host-`.
- Without "Keep me signed in", the access and refresh cookies also end when the browser closes.
- The JWT holds the user ID, the session ID, and dates. It holds **no role**. Role and account status are read from the database for every request, so a suspension applies at once.
- The database stores only a SHA-256 digest of each refresh token.
- Page scripts cannot read any token, and nothing about the session is written to browser storage.

## Refresh rotation

Each session is one record per signed-in device. Its ID stays the same while its refresh token changes.

| The presented token is | Result |
| --- | --- |
| The current one | Replaced by a new one. The update only succeeds while the token is still current, so one of several simultaneous requests wins |
| One that was replaced less than 10 seconds ago | `409 SESSION_ROTATED`. Another tab, or the page before, was faster. The website waits briefly for the new cookie and repeats the original request. Renewals are sent with `keepalive`, so the cookie arrives even when the page is left |
| One that was replaced earlier | Treated as stolen. The session ends with `401 SESSION_REVOKED`, and `REFRESH_TOKEN_REUSED` is recorded |
| Unknown, expired, or revoked | `401 AUTH_REQUIRED`, and the cookies are cleared |

The record remembers the last 50 replaced tokens. Browser tabs also share one lock, so they normally send one renewal between them.

A session has a fixed end date. Using it does not extend it.

## Registration and verification

1. `POST /auth/register` always gives the same answer, whether or not the email is known. An existing owner gets an email that says someone tried to register.
2. The account is `PENDING_VERIFICATION` and cannot sign in.
3. The link carries its token after `#`, so it does not reach server logs. It works once, for 24 hours.
4. In the browser that registered, one click verifies the address. **Any other browser must choose the password.** Otherwise someone could register with another person's email and wait for them to confirm it.

## Google sign-in

- Uses the authorization code flow with `state`, `nonce`, and PKCE, through `openid-client`. The ID token's signature, issuer, audience, and dates are checked.
- Accounts are matched by Google's permanent account ID, **never by email**. If the email already belongs to a FOODBOX account, the person must sign in with their password first and then link Google under Account Security.
- Google sign-in only creates and opens `CUSTOMER` accounts. Staff use passwords.
- FOODBOX does not keep Google's tokens.

## States on the website

| State | Shown to the visitor |
| --- | --- |
| Loading | A short "checking" message. Private pages show nothing yet |
| Signed in | The page |
| Signed out | The sign-in page, then back to where they were going |
| Session ended | The sign-in page with "Your session has ended" |
| API unreachable | An error with a retry button. The visitor is **not** treated as signed out |

The return address must be a page of this website that the role may open. See `src/lib/return-path.js`.
