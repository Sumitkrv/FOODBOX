# Delivery partner portal, dispatch, tracking, and COD custody (Phase 13)

Phase 13 adds administrator-provisioned delivery agent profiles, dispatch assignment with atomic concurrency protection, a mobile-first delivery partner portal (`/delivery-agent/*`), permission-based browser GPS tracking with authenticated polling, optional HMAC delivery verification codes, failed-delivery exception handling, and a separate cash custody handover ledger.

## Architecture

```mermaid
flowchart LR
  Admin["Admin (/admin/dispatch, /delivery-agents, /cash-handovers)"] -->|/api/v1/admin/*| API["Express 5 API"]
  Agent["Delivery Agent (/delivery-agent/*)"] -->|/api/v1/delivery-agent/*| API
  Customer["Customer (/account/orders/:number/tracking)"] -->|/api/v1/orders/:number/tracking| API
  API --> Dispatch["delivery-dispatch.js"]
  API --> Ops["delivery-agent.js"]
  API --> Track["delivery-tracking.js"]
  Ops --> OrderLife["order-records.js (moveOrder)"]
  Ops --> COD["CodCollection (single-use)"]
  Dispatch --> DB[("MongoDB Replica Set")]
  Ops --> DB
  Track --> DB
```

## Assignment state machine

```mermaid
stateDiagram-v2
  [*] --> OFFERED : admin assign / reassign
  OFFERED --> ACCEPTED : agent accepts before expiry
  OFFERED --> DECLINED : agent declines with reason
  OFFERED --> EXPIRED : deadline passed
  OFFERED --> REVOKED : admin reassigns
  ACCEPTED --> PICKED_UP : checklist confirmed -> order out_for_delivery
  ACCEPTED --> REVOKED : admin reassigns
  PICKED_UP --> COMPLETED : proof code (if enabled) -> order delivered
  PICKED_UP --> FAILED : failure reason -> order delivery_failed
  PICKED_UP --> REVOKED : admin reassigns with custody transfer confirmation
```

## Real-time tracking & hosting notes

- Tracking currently uses **authenticated REST snapshots with 15-second polling fallback** while an order is `out_for_delivery`. No WebSocket server is bundled because the static Vercel frontend cannot host persistent WebSockets.
- GPS sharing is **explicit opt-in only** via `navigator.geolocation.watchPosition` and stops automatically on completion, failure, reassignment, suspension, unmount, or explicit **Stop sharing location**.
- Logical tracking access is terminated immediately when an assignment ends or is reassigned, regardless of MongoDB TTL cleanup timing.
- `MAP_PROVIDER` and `ROUTING_PROVIDER` default to `disabled`; no road ETA or vehicle animation is fabricated.

## Cash custody vs customer revenue

`CashHandover` records physical cash transferred from a delivery agent to FOODBOX (`PENDING_HANDOVER`, `HANDOVER_RECORDED`, `RECONCILED`, `DISPUTED`). It never creates a second `Payment` record or additional customer revenue.
