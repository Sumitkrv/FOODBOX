# 07. Implementation roadmap

Work on one phase at a time, and start each phase only when the owner asks for it.

A phase is complete when its features work end to end, its tests, lint, and build pass, the [issue register](06-ISSUE-REGISTER.md) and README are current, and remaining gaps are written down.

**Already built** lists work that exists in the code. It still has to be checked against the full scope when its phase starts.

| Phase | Scope | Already built | Still to do |
| --- | --- | --- | --- |
| **01** Audit and baseline fixes | Audit, research, architecture, critical fixes | All | Complete |
| **02** Backend and database foundation | API structure, configuration, models, errors, logging, API reference, tests | All | Complete. See [verification](14-PHASE-02-VERIFICATION.md) |
| **03** Authentication and authorization | Accounts, sessions, roles, permissions | All | Complete. See [verification](19-PHASE-03-VERIFICATION.md). Google and email need real accounts to confirm |
| **04** Products, recipes, categories, add-ons | Catalogue management | All | Complete. See [verification](24-PHASE-04-VERIFICATION.md). Image uploads need a real Cloudinary account to confirm |
| **05** Catalogue and customization | Browsing and product options | All | Complete. See [verification](29-PHASE-05-VERIFICATION.md). Ingredient swaps wait for approved swaps from the business |
| **06** Ingredient inventory | Suppliers, batches, expiry, movements, reservations, alerts | All | Complete. See [verification](34-PHASE-06-VERIFICATION.md). Real stock must be entered by the business |
| **07** Cart, pricing, wishlist, coupons | Buying tools | All | Complete. See [verification](39-PHASE-07-VERIFICATION.md). The business must confirm the GST rules and create its own coupons |
| **08** Serviceability and checkout | Zones, slots, checkout | All | Complete. See [verification](44-PHASE-08-VERIFICATION.md). The business must set up its real delivery areas, windows, and tax rules |
| **09** Order lifecycle | Orders from placement to delivery | All | Complete. See [verification](49-PHASE-09-VERIFICATION.md). Delivery-agent assignment belongs to Phase 13 |
| **10** Payments and refunds | Razorpay **test mode** | Online payment, webhooks, refunds, reconciliation, cash collection, receipts, payment ledger | Built, see [verification](52-PHASE-10-VERIFICATION.md). Not yet verified with a Razorpay account. Tax invoices wait for the business's tax details |
| **11** Weekly menus and subscriptions | Recurring boxes | Data models, read-only list | Menus, sign-up, skip, pause, cancel, billing |
| **12** Customer dashboard | Self-service | Orders, addresses, wishlist, profile, password, devices | Email change, unlinking Google, data export and deletion |
| **13** Delivery-agent portal | Assigned deliveries | Nothing | Assignments, status updates, proof, cash. GPS only from a real source |
| **14** Admin and analytics | Reports and users | Three totals; catalogue changes are recorded | Reports, user management, audit page |
| **15** Reviews, notifications, support | Communication | Verified reviews, order emails | Notifications, tickets, newsletter with consent |
| **16** UI, responsiveness, performance | Quality | Responsive pages, basic accessibility | Code splitting, images, page titles, full accessibility review |
| **17** Security audit and testing | Assurance | Unit, API, and browser tests | CI, security review, load tests, more browsers, shared rate limits |
| **18** Deployment and readiness | Release | Nothing | Hosting, backups, monitoring, business details, legal review |

## Order of work

- Phase 4 needs the ingredient list from Phase 2. Phase 6 needs the versioned recipes from Phase 4.
- Phase 10 uses the timed holds from Phase 6, the `pending_payment` status, and the payment records kept apart from fulfillment since Phase 9.
- Phase 11 needs online payments from Phase 10 and zones from Phase 8.
- Phase 13 builds on the delivery-agent accounts from Phase 3.
- Nothing is released before Phase 18. ISSUE-11 and ISSUE-29 block release.

## Needed from the owner

| Needed | For phase |
| --- | --- |
| MongoDB Atlas, email, Google, and image hosting accounts | 2, 3, 4 |
| Verified recipes, nutrition, allergens, storage, and shelf life | 4 |
| Suppliers, real stock counts, stock levels, ingredient lists of extras, and rules for expired food | 6 |
| Real delivery areas, fees, windows, capacity, and cutoff times (entered in Admin) | 8 |
| GST treatment (the checkout stays closed without it) and invoice details | 8, 9 |
| Razorpay test account | 10 |
| Support contact details, FSSAI licence, reviewed policies | 15, 18 |
