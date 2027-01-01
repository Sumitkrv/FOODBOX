# 09. Backend architecture

How the API in `server/` is built. Decisions and security rules are in [03](03-SYSTEM-ARCHITECTURE.md).

## Layers

| Layer | Folder in `server/src` | Responsibility |
| --- | --- | --- |
| Start and stop | `server.js`, `lifecycle.js` | Process signals, database connection, background jobs |
| Application | `app.js` | Builds the Express app without opening a port, so tests can use it |
| HTTP | `routes`, `controllers`, `middleware` | Reads requests and sends replies |
| Input rules | `validators` | Strict Zod schemas |
| Business rules | `services` | Pricing, stock, orders, accounts. See [authentication](15-AUTHENTICATION-ARCHITECTURE.md) |
| Data | `models` | Mongoose schemas and indexes |
| Reference | `docs` | API operations, reply schemas, and error codes |
| Settings | `config` | Environment, logger, database |

Small routes call a service directly. A controller is added only when a route has more to do.

## Request flow

```mermaid
flowchart TD
  R[Request] --> L[Request ID and log]
  L --> H[Security headers and allowed websites]
  H --> Q[Rate limit]
  Q --> J[JSON only, size limit]
  J --> S[Sign-in and role, where needed]
  S --> C[CSRF check for changes]
  C --> Z[Zod validation]
  Z --> B[Service and database]
  B --> O[Reply]
  L -. any failure .-> E[Error handler]
  E --> O
```

- Health checks skip the rate limit, so hosting probes always get an answer.
- Validated values are stored in `res.locals`. Handlers never pass `req.body` to the database.
- Express 5 forwards errors from async handlers, so handlers do not need `try` and `catch`.

## Error handling

Throw `AppError(status, code, message, details, cause)` for expected problems. The client receives the code, message, and details. The `cause` is used only for the server log.

| Problem | Reply |
| --- | --- |
| Broken JSON | 400 `INVALID_JSON` |
| Unknown address | 404 `NOT_FOUND` |
| Known address, wrong method | 405 `METHOD_NOT_ALLOWED` with an `Allow` header |
| Duplicate value, or record changed by someone else | 409 |
| Body too large | 413 `PAYLOAD_TOO_LARGE` |
| Body is not JSON | 415 `UNSUPPORTED_MEDIA_TYPE` |
| Invalid input or ID | 422 `VALIDATION_ERROR` with field details |
| Too many requests | 429 `RATE_LIMITED` |
| Database unreachable | 503 `DATABASE_UNAVAILABLE` |
| Anything else | 500 `INTERNAL_ERROR`, with no internal details |

Every code is listed in `server/src/docs/errors.js`. A test fails if the code and this list differ.

## Health checks

| Address | Answers 200 when | Use for |
| --- | --- | --- |
| `/health/live` | The process runs | Restart checks |
| `/health/ready` | The database answers a ping within one second, and the API is not shutting down | Traffic routing |
| `/health` | The process runs. The body says `ok` or `degraded` | People |

## Database connection

- One shared connection pool. Overlapping connection requests share one attempt.
- At startup, network failures are retried with growing pauses, 3 attempts by default. Wrong passwords and invalid addresses fail at once. If every attempt fails, the process exits with code 1.
- After startup, the driver reconnects by itself. Requests that need the database receive `503` until then.
- Connection changes are logged without the connection string.

## Shutdown

On `SIGINT` or `SIGTERM`, the API:

1. Reports itself as not ready and accepts no new connections.
2. Finishes current requests and background jobs, for up to 10 seconds.
3. Closes the database connection and exits with code 0, or 1 if requests had to be cut off.

## Logging

Development prints short lines. Production prints JSON. Each request logs its ID, method, route pattern, status, and duration.

Bodies, query strings, and headers are not logged. Passwords, tokens, cookies, connection strings, emails, phone numbers, and addresses are also redacted if code passes them to the logger by mistake.

## Before running several copies

- **Rate limits** are counted in each process. Use an edge limit or a shared store.
- **Proxy:** set `TRUST_PROXY_HOPS` to the exact number of proxies. If it is too high, clients can fake their address. If it is too low, all visitors share one limit.
- **Background jobs** claim each email in the database, so several copies are safe.

## Decisions made in Phase 2

| Choice | Reason |
| --- | --- |
| Kept the Node test runner and `fetch` instead of adding Vitest and Supertest | The existing tests used them, and the result is the same |
| Kept existing file names, statuses, and port 4000 | Renaming would break stored data and working code |
| Generated the API reference from the validators | The reference cannot drift from the real input rules |
| Left accounts, carts, and orders in place | They already worked. No new features from later phases were added |
