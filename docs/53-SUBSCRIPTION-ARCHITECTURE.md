# Weekly menus, meal boxes, and subscriptions architecture

Phase 11 extends FOODBOX with rotating weekly menus, versioned meal box plans, a guided box builder, grouped cart boxes, manual and optional Razorpay automatic subscriptions, durable cycle scheduling, and ingredient demand forecasting.

## High-level architecture

```mermaid
flowchart LR
  UI["React UI (/weekly-menu, /build-your-box, /account/subscriptions, /admin/*)"] -->|/api/v1| API["Express 5 API"]
  API --> Menus["menus.js / box-plans.js / boxes.js"]
  API --> Subs["subscriptions.js / subscription-cycles.js"]
  API --> Billing["subscription-billing.js"]
  API --> Admin["subscription-admin.js (forecast & figures)"]
  Menus --> DB[("MongoDB Replica Set")]
  Subs --> DB
  Billing --> Razorpay["Razorpay Subscriptions API (optional)"]
  Razorpay -->|"Signed webhooks (/payments/razorpay/webhook)"| WH["payment-webhooks.js"]
  WH --> Billing
  Worker["subscription-jobs.js (DB-leased)"] --> DB
  Worker --> Billing
  Subs --> Checkout["Phase 08-10 checkout, orders & payments"]
```

## Core data model

```mermaid
erDiagram
  WeeklyMenu ||--o{ MenuVersion : "freezes"
  BoxPlan ||--o{ BoxPlanVersion : "freezes"
  Subscription }o--|| BoxPlanVersion : "accepted planVersion"
  Subscription ||--o{ SubscriptionCycle : "schedules"
  Subscription ||--o{ SubscriptionConsent : "records explicit consent"
  Subscription ||--o{ SubscriptionEvent : "append-only audit"
  Subscription ||--o| SubscriptionJob : "leased background work"
  SubscriptionCycle }o--o| MenuVersion : "chosen from"
  SubscriptionCycle }o--o| CheckoutSession : "bounded hold"
  SubscriptionCycle }o--o| Order : "confirmed order (at most one)"
  Order }o--o| Payment : "verified payment"
```

## Subscription state machine

```mermaid
stateDiagram-v2
  [*] --> AWAITING_AUTHORIZATION : AUTO_RENEWAL enroll
  [*] --> ACTIVE : MANUAL_RENEWAL enroll
  AWAITING_AUTHORIZATION --> ACTIVE : verified authorization
  AWAITING_AUTHORIZATION --> CANCELLED : expired or cancelled
  ACTIVE --> PAUSE_REQUESTED : auto pause requested
  ACTIVE --> PAUSED : manual pause
  ACTIVE --> PAST_DUE : provider pending/halted
  ACTIVE --> CANCEL_REQUESTED : auto cancel requested
  ACTIVE --> CANCELLED : manual cancel
  ACTIVE --> COMPLETED : provider completed
  PAUSE_REQUESTED --> PAUSED : provider confirmed
  PAUSE_REQUESTED --> ACTIVE : rejected or timed out
  PAUSED --> ACTIVE : resumed
  PAST_DUE --> ACTIVE : payment recovered
  CANCEL_REQUESTED --> CANCELLED : provider confirmed
  ACTIVE --> RECONCILIATION_REQUIRED : exception
  RECONCILIATION_REQUIRED --> ACTIVE : reconciled
  RECONCILIATION_REQUIRED --> CANCELLED : cancelled
```

## Cycle state machine

```mermaid
stateDiagram-v2
  [*] --> UPCOMING
  UPCOMING --> SELECTION_REQUIRED : missing choice
  SELECTION_REQUIRED --> UPCOMING : meals chosen
  UPCOMING --> LOCKED : deadline passed with valid box
  UPCOMING --> AWAITING_PAYMENT : checkout hold prepared
  LOCKED --> AWAITING_PAYMENT : checkout hold prepared
  AWAITING_PAYMENT --> ORDER_CONFIRMED : verified payment or COD
  AWAITING_PAYMENT --> UPCOMING : checkout released before deadline
  AWAITING_PAYMENT --> FAILED : charge failed
  UPCOMING --> SKIPPED : customer skip / paused / cancelled
  SELECTION_REQUIRED --> EXPIRED : delivery date passed
  AWAITING_PAYMENT --> RECONCILIATION_REQUIRED : unfulfillable capture
  RECONCILIATION_REQUIRED --> ORDER_CONFIRMED : resolved
```

## Key design invariants

- **One source of truth:** Weekly menu entries reference existing `MealKit` records. Products and recipes are never copied into unrelated menu documents.
- **Immutable versions:** Publishing a `WeeklyMenu` creates a frozen `MenuVersion`; publishing a `BoxPlan` creates a frozen `BoxPlanVersion`. Existing carts, subscriptions, and confirmed orders keep their accepted versions.
- **Calendar accuracy:** Scheduling uses `Asia/Kolkata` calendar dates in `server/src/services/schedule.js` and stores UTC instants. Monthly plans compute from `anchorDate` so `Jan 31 -> Feb 28/29 -> Mar 31` never drifts.
- **Zone precedence:** An area-specific published menu overrides an overlapping global menu for that delivery zone. A MongoDB lock document (`locks._id = "menu-publication"`) serializes concurrent menu publications.
- **No indefinite reservations:** A 28-day lookahead creates `SubscriptionCycle` records only. Ingredients and delivery slots are held only inside bounded `CheckoutSession` windows (manual checkout or the 48-hour pre-charge guard window).
- **Single payment finalization path:** Recurring charges flow through `applyPayment` in `payment-finalization.js`, using authoritative gateway reads (`fetchPayment`, `subscriptionInvoices`) and the same idempotent order creation services from Phases 08–10.
- **Separate state concepts:** Subscription status, Razorpay mandate status, cycle status, order fulfillment status, and order payment status are stored and updated independently.
