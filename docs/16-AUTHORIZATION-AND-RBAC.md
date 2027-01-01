# 16. Authorization and roles

## Roles

| Role | How an account gets it |
| --- | --- |
| Guest | No account |
| `CUSTOMER` | Registration or Google sign-in |
| `ADMIN` | An operator runs `admin:bootstrap` |
| `DELIVERY_AGENT` | An operator runs `agent:create` |

An account has one role, and it cannot change. A `role` field in any request is rejected. Someone who needs two roles uses two email addresses.

## Permissions

| Action | Guest | Customer | Delivery agent | Admin |
| --- | --- | --- | --- | --- |
| Browse products, use a cart (a guest's cart stays in the browser) | Yes | Yes | Yes | Yes |
| Own profile, password, and signed-in devices | No | Yes | Yes | Yes |
| Own addresses, wishlist, orders, and reviews | No | Yes | Yes | Yes |
| PIN code and delivery window lookup | Yes | Yes | Yes | Yes |
| Prepare, view, cancel, and order an own checkout | No | Yes | No | No |
| Place, cancel, and reorder own orders (placing: customer only) | No | Yes | Cancel and reorder | Cancel and reorder |
| Fulfillment: prepare, issue, pack, dispatch, deliver, resolve, record cash | No | No | No | Yes |
| Pay for an own checkout, and confirm that payment | No | Yes | No | No |
| See the payment and document of an own order | No | Yes | Yes | Yes |
| Payment ledger, reconciliation, and refunds | No | No | No | Yes |
| Delivery areas and slots | No | No | No | Yes |
| Link Google | No | Yes | No | No |
| Open `/delivery` | No | No | Yes | No |
| See assigned deliveries | No | No | Phase 13 | Phase 13 |
| Everything under `/api/v1/admin` | No | No | No | Yes |

Delivery agents have **no delivery data yet**. Their page says so.

## How the API decides

| Check | Where | Refusal |
| --- | --- | --- |
| Signed in, and the account is `ACTIVE` | `authenticate` | 401 `AUTH_REQUIRED` |
| Role | `requireRole("ADMIN")` on the whole `/admin` router, so a new admin route is protected from the start | 403 `FORBIDDEN`, recorded as `ACCESS_DENIED` |
| Ownership | The signed-in user's ID is part of the database query | 404. The reply does not reveal that the record exists |
| CSRF, for every change | `cookies.csrf` | 403 `INVALID_CSRF` or `ORIGIN_FORBIDDEN` |

An unverified account can never be `ACTIVE`, so `authenticate` also covers email verification.

## Account statuses

| Status | Can sign in | Set by |
| --- | --- | --- |
| `PENDING_VERIFICATION` | No | Registration |
| `ACTIVE` | Yes | Email verification, Google, or a staff command |
| `SUSPENDED` | No, and open sessions stop at once | Nobody yet. Admin user management is Phase 14 |
| `DEACTIVATED` | No, and open sessions stop at once | Nobody yet (Phases 12 and 14) |

## Create staff accounts

Run in PowerShell from the repository root, after `server/.env` points to the right database:

```powershell
npm --prefix server run admin:bootstrap
npm --prefix server run agent:create
```

The command shows the environment and database, and asks you to type the database name. It then asks for a name, an email, and a password twice. The password is not shown.

- The password is never read from a setting, a file, or the command line, and there is no default.
- It refuses an email that already has an account, so it cannot promote a customer.
- The API never creates an administrator by itself.
- The new account is recorded as `ACCOUNT_PROVISIONED`.

## On the website

`RequireAuth` guards the private pages. It improves the experience but **is not the protection**: the API checks every request itself.

| Path | Needs |
| --- | --- |
| `/dashboard`, `/dashboard/security`, `/track`, `/orders/:number` | Signed in |
| `/checkout` | `CUSTOMER` |
| `/admin` and everything under it | `ADMIN` |
| `/delivery` | `DELIVERY_AGENT` |

`/account/security` redirects to `/dashboard/security`. After sign-in, admins go to `/admin`, agents to `/delivery`, and customers to `/dashboard`, unless they were on their way to another page.

## Add a protected route

1. Put admin routes on the existing admin router in `server/src/routes/private.js`. For another role, use `authenticate` and then `requireRole(...)`.
2. Add the user's ID to the query for anything a customer owns.
3. Add `cookies.csrf` to every change.
4. Describe the route in `server/src/docs/operations.js`.
5. Test it as a guest, with the wrong role, and with another person's record.
