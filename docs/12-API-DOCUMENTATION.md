# 12. API documentation

The interactive reference lists every route that exists, with inputs, replies, errors, and access rules. Planned routes are only in the [API contract](05-API-CONTRACT.md#planned-endpoints).

| Address | Content |
| --- | --- |
| `http://localhost:5173/api/docs` | Swagger UI, through the website |
| `http://127.0.0.1:4000/api/docs` | Swagger UI, directly from the API |
| `/api/openapi.json` | OpenAPI 3.1 document |

Both are available in development and testing. In production they return 404.

## Try a request

Use the `localhost:5173` address. Requests that change data are refused from the direct address, because it is not an allowed website.

1. Run `GET /api/v1/auth/csrf` and copy `csrfToken`.
2. For any other method, paste it into the `X-CSRF-Token` field.
3. For routes that need an account, run `POST /api/v1/auth/login` first. The browser keeps the session cookie.
4. Get a new CSRF token after signing in, because the token belongs to the session.
5. For stock changes, enter a new value of at least 16 characters in the `Idempotency-Key` field for each action.

Example: call `POST /products/{slug}/availability` with a size and quantity to see whether it can be made. It changes nothing.

Other requests change your real development database.

## How it is made

| File in `server/src/docs` | Content |
| --- | --- |
| `operations.js` | One entry per route |
| `responses.js` | Zod schemas for replies |
| `errors.js` | Error codes and their status |
| `openapi.js` | Builds the document |

Input rules come from `server/src/validators`, the same schemas that check real requests.

## When you add or change a route

1. Add or edit its entry in `operations.js`.
2. Add its reply to `responses.js`, and new error codes to `errors.js`.
3. Call it in `server/test/contract.integration.test.js`.
4. Update the [API contract](05-API-CONTRACT.md).

Tests fail if a route is missing from the reference, if the reference lists a route that does not exist, or if an error code is not listed. The contract test compares real replies with the documented schemas. It currently covers 122 of 135 operations and prints the ones it does not cover.
