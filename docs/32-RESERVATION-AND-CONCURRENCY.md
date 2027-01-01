# 32. Reservations and concurrency

A reservation sets ingredients aside before they leave the shelf. It lowers what others can order, but not the stock on hand.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> HELD: everything available
  HELD --> COMMITTED: order placed
  HELD --> RELEASED: given up
  HELD --> EXPIRED: time ran out
  HELD --> INVALIDATED: batch quarantined or recalled
  COMMITTED --> CONSUMED: ingredients issued
  COMMITTED --> RELEASED: order cancelled
  RELEASED --> [*]
  EXPIRED --> [*]
  INVALIDATED --> [*]
  CONSUMED --> [*]
```

| Step | On hand | Reserved |
| --- | --- | --- |
| Hold | Same | Up |
| Commit | Same | Same |
| Release, expire, invalidate | Same | Down |
| Consume | Down | Down |

Final states never change again. Nothing is deleted.

## Connection with orders

| Event | Stock |
| --- | --- |
| Meal added to the cart, or priced | Nothing |
| Order placed with cash on delivery | Hold and commit, in the same transaction as the order |
| Order cancelled before its ingredients are issued | Release |
| Administrator issues the ingredients (needed before `packed`) | Consume |
| Order cancelled after issuing | Nothing returns by itself. Staff decide what can be used and record it as an adjustment |

Orders from before this phase have no reservation. They move no ingredient stock.

Holds with a time limit are ready for online payment in Phase 10. Today only tests and future services create them, because cash orders commit at once.

## Service functions

`reserveInventory`, `commitReservation`, `releaseReservation`, `expireReservation`, `consumeReservation`, `invalidateReservation`, and `reallocateReservation` are in `server/src/services/reservations.js`. Each one can run alone or join the caller's transaction. None is a public route.

## Why stock cannot be oversold

1. **One transaction.** All batches, movements, the reservation, and the order are saved together or not at all.
2. **Conditions in the write.** The database lowers a balance only if enough is left at that moment. An earlier reading is never trusted.
3. **Conflicts repeat.** If two requests change the same batch, one wins. The other starts again from the new numbers and gets `STOCK_UNAVAILABLE` if too little is left.
4. **One operation counts once.** Each operation has an ID. A unique index on operation and batch makes a second movement impossible.

Tests ran two 700 g requests against 1,000 g in ten rounds, and thirty simultaneous requests over several ingredients. See the [results](34-PHASE-06-VERIFICATION.md#concurrency).

## Transactions

| Setting | Value |
| --- | --- |
| Read concern | `snapshot` |
| Write concern | `majority` |
| Attempts | Up to 40, with a short random pause, then `503 TOO_BUSY` |
| Commit limit | 10 seconds |

Transactions need a [replica set](10-DATABASE-SETUP.md#why-a-replica-set). With accounts enabled, the API refuses to start on a standalone server. If one is used anyway, a stock change returns `503 TRANSACTIONS_UNAVAILABLE` and saves nothing. There is no weaker fallback.

## Expired holds

Every `INVENTORY_SWEEP_INTERVAL_SECONDS` (60), the API looks for overdue holds in the database and releases them one at a time. It also continues interrupted quarantines and updates alerts.

- What is due is read from the database, not from timers in memory, so a restart loses nothing.
- Several API processes can run it together. Each hold ends once.
- A hold past its time cannot be committed, even if the job has not run yet.
- MongoDB's automatic deletion (TTL) is not used, because deleting a hold would not return its stock.

`INVENTORY_RESERVATION_TTL_SECONDS` (900) sets how long a hold lasts.

## Repeated requests

Admin changes need an `Idempotency-Key` header with 16 to 100 letters, digits, hyphens, or underscores. Repeating the same request returns the first result. The same key with other content returns `409 IDEMPOTENCY_CONFLICT`. The admin pages keep the key when a reply is lost, so pressing the button again is safe.

## Consistency check

```powershell
npm --prefix server run inventory:check
```

It compares each batch with the sum of its movements and with the open reservations, all at one moment in time. It is also a button under **Admin > Inventory**. It reports differences and repairs nothing. The command ends with exit code 1 if it finds one.

A difference should never happen through the application. It means the database was changed directly, or restored in part. Quarantine the batch, find the cause, and compare with a backup. A correction in Admin does not remove the difference, because it changes the balance and the history by the same amount.
