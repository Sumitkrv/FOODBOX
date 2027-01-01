# 01. Repository audit

Audited on 29 December 2026.

## Two versions of the project

The audit covers two different states, and they should not be confused.

| | Committed `main` (`4463f51`) | Working tree at the start of Phase 1 |
| --- | --- | --- |
| Where it runs | Matches the behaviour reported on the live site | Local only, uncommitted |
| Backend | None | Express API in `server/` with 18 Mongoose models |
| Data | Hardcoded in the frontend | MongoDB through `/api/v1` |
| Admin and dashboard | Public | Session and role required |

The uncommitted work already covers parts of roadmap phases 2 to 9. Phase 1 kept that work and fixed what was still wrong in it. No backend features from later phases were added.

## Installed stack

| Area | Installed version |
| --- | --- |
| Runtime | Node 20.20.2, npm 10.8.2 |
| Frontend | React 19.2.6, React Router 7.18.8 (was 7.15.1), Framer Motion 12.39.0, lucide-react 0.563.0 |
| Build | Vite 7.3.3, Tailwind CSS 4.3.0, ESLint 9.39.4 |
| API | Express 5.3.0, Mongoose 9.13.7, Zod 4.6.7, helmet 8.3.1, jose 6.3.1, bcryptjs 3.0.3, pino 10.4.0, sharp 0.35.6, nodemailer 11.4.1, cloudinary 2.12.1 |
| Tests | `node:test`, Playwright (added in Phase 1) |

The README listed `react-helmet-async`, which was never installed. Phase 1 removed the claim. `next.config.ts`, `next-env.d.ts`, `tsconfig.json`, `.eslintrc.json`, and `postcss.config.mjs.bak` are leftovers from a Next.js version and nothing reads them.

## Structure

| Path | Purpose |
| --- | --- |
| `src/main.jsx`, `src/App.jsx` | Entry point, providers, and all routes |
| `src/context/` | Auth, cart, wishlist, and theme state |
| `src/lib/` | API client, catalogue and order helpers, pricing, nutrition, address checks, site details |
| `src/pages/`, `src/components/`, `src/layouts/` | Screens, shared UI, admin shell |
| `server/src/` | `routes`, `controllers`, `middleware`, `validators`, `services`, `models`, `config` |
| `server/scripts/` | Indexes, seed, catalogue migration, admin bootstrap |
| `tests/unit`, `tests/e2e`, `server/test` | Frontend unit, browser, and API tests |

Provider order is Router, Theme, Auth, Cart, Wishlist. The cart and wishlist depend on the current session.

## Route inventory

| Route | Access | Data source | State |
| --- | --- | --- | --- |
| `/` | Public | Featured kits from the API, static copy | Working |
| `/meal-kits` | Public | API with search, filters, sorting, paging | Working |
| `/product/:id` | Public | API | Working |
| `/about`, `/terms`, `/privacy` | Public | Static | Working, needs business and legal review |
| `/contact` | Public | `src/lib/site.js` | Form disabled until a support email is set |
| `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/resend-verification` | Public | API | Working; emails need SMTP |
| `/checkout` | Signed in | API | Working, cash on delivery only |
| `/track` | Signed in, own orders | API | Working status timeline; no GPS |
| `/dashboard`, `/dashboard/orders/:number`, `/dashboard/security` | Signed in | API | Working |
| `/admin` | Admin | API totals | Totals live; sales reports unavailable |
| `/admin/orders`, `/admin/orders/:number` | Admin | API | Working |
| `/admin/catalogue`, `/admin/inventory` | Admin | API | Working; stock is per finished kit |
| `/admin/delivery`, `/admin/coupons` | Admin | API | Working: list, create, enable, disable |
| `/admin/users`, `/admin/payments`, `/admin/analytics` | Admin | None | Unavailable state |
| `/404`, `*` | Public | Static | Working |

## From control to implementation

| Control | Handler | Result |
| --- | --- | --- |
| Add to Box | `CartContext.addItem` → `POST /cart/items` | Stored in MongoDB by kit, SKU, and add-on codes |
| Cart quantity, remove, clear | `PATCH` or `DELETE /cart…` with `version` | Stale edits return 409 |
| Apply coupon | `PUT /cart/coupon` | Eligibility checked on the server |
| Save address | `POST` or `PATCH /addresses` | Checked in the browser and the API |
| Review order, Place order | `POST /checkout/quotes`, then `/checkout/orders` | One transaction for stock, slot, order, and pending payment |
| Heart | `PUT` or `DELETE /wishlist/:id` | Signed-in customers |
| Cancel, reorder, receipt | `/orders/:number/…` | Owner only |
| Save stock, create coupon, add slot, move order, record cash | `/admin/…` | Admin only |
| Newsletter (baseline) | `setTimeout`, then "You're in!" | False success. Removed |
| Contact form (baseline) | `preventDefault()` only | Did nothing. Now disabled with a reason |
| App Store and Google Play (baseline) | No handler | Buttons that did nothing. Now plain text |
| Social icons, Careers, Blog (baseline) | `#` or `/about` | Placeholder links. Hidden or removed |

## Main findings

Full details are in the [issue register](06-ISSUE-REGISTER.md).

- **Hardcoded data in the working tree:** admin users, payments, analytics, and half of the overview were still invented. Removed.
- **Marketing claims:** many unsupported statements, including customer counts, ratings, testimonials, a GBP price, "Live GPS tracking", "Michelin-experienced chefs", "GDPR & DPB Compliant", and placeholder contact details. Removed or replaced with statements the code supports.
- **Lost feature:** the backend seed offered one fixed serving size, so customers could no longer choose servings as they can on the live site. Restored as stocked one to four serving options.
- **Security:** signed-out page views used up the login rate limit for a shared IP address. Fixed.
- **Lint:** 308 errors, of which 296 came from a rule that did not recognise JSX. The configuration and all 12 real errors are fixed.
- **Performance:** one 591 kB JavaScript bundle, and `public/family-feast.png` is 10.3 MB. Deferred to Phase 16.
- **Unused components:** `Testimonials`, `Offers`, `SmartFeatures`, `Categories`, `FeaturedProducts`, and `FloatingOrderButton` are not mounted. They were kept, but the invented testimonials and offers were deleted. `SmartFeatures` still describes features that do not exist and must not be mounted as is.
- **Dependencies:** production packages have no known advisories after the React Router update. 13 development-tool advisories remain, 2 of them critical (`vite`, `cross-spawn`).
- **Project instructions:** there was no `AGENTS.md`, `CLAUDE.md`, or `docs/` folder. Phase 1 created `AGENTS.md` and `docs/`.

## Environment variables

The API validates every variable at startup in `server/src/config/env.js`. `server/.env.example` lists them. The frontend uses no `VITE_` variables. `FOODBOX_API_TARGET` only sets the local development proxy. A pattern scan of tracked and new files found no credentials. `server/.env` is ignored by Git.
