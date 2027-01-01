# 46. Order state machine

The list of allowed changes is `orderTransitions` in `server/src/models/order-status.js`. Anything not listed is refused with `INVALID_ORDER_TRANSITION`.

```mermaid
stateDiagram-v2
  [*] --> confirmed: placed (cash on delivery)
  pending_payment --> confirmed: payment verified (Phase 10)
  pending_payment --> cancelled
  confirmed --> preparing
  preparing --> packed: ingredients issued + packing confirmed
  packed --> out_for_delivery
  out_for_delivery --> delivered
  out_for_delivery --> delivery_failed: reason
  delivery_failed --> out_for_delivery
  delivery_failed --> cancelled

  confirmed --> fulfillment_exception
  preparing --> fulfillment_exception
  packed --> fulfillment_exception
  fulfillment_exception --> confirmed: resolved
  fulfillment_exception --> preparing: resolved
  fulfillment_exception --> packed: resolved

  confirmed --> cancelled
  preparing --> cancelled
  packed --> cancelled
  fulfillment_exception --> cancelled
  delivered --> [*]
  cancelled --> [*]
```

`pending_payment` is reserved for online payment. Nothing creates it now.

## Matrix

| From \ to | confirmed | preparing | packed | out for delivery | delivered | delivery failed | cancelled | exception |
| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| pending payment | ✔ | | | | | | ✔ | |
| confirmed | | ✔ | | | | | ✔ | ✔ |
| preparing | | | ✔ | | | | ✔ | ✔ |
| packed | | | | ✔ | | | ✔ | ✔ |
| out for delivery | | | | | ✔ | ✔ | | |
| delivery failed | | | | ✔ | | | ✔ | |
| exception | ✔ | ✔ | ✔ | | | | ✔ | |
| delivered | | | | | | | | |
| cancelled | | | | | | | | |

## What each change needs

| Change | Who | Needs |
| --- | --- | --- |
| Placed → confirmed | Customer | A reserved checkout that is still valid. See [placement](47-ORDER-TRANSACTIONS-AND-FULFILLMENT.md#placing-an-order) |
| → preparing | Admin | Ingredients committed to the order, and usable batches |
| Issue ingredients (no status change) | Admin | Status preparing, not issued before, usable batches |
| → packed | Admin | Ingredients issued, `packingConfirmed: true`, usable batches |
| → out for delivery | Admin | Usable batches. It records the actual handover |
| → delivered | Admin | Status out for delivery |
| → delivery failed | Admin | A reason, which the customer sees |
| → exception | Admin or system | A reason. Staff only |
| Exception → the stage it stopped in | Admin | Usable batches, after other stock if needed, and a note |
| → cancelled | Customer, admin, or payment expiry | See [cancellation](48-CANCELLATION-AND-REORDER.md) |

Every admin change also needs the `version` of the order that was on screen (`ORDER_CHANGED` otherwise) and an `Idempotency-Key`.

## Fulfillment exceptions

An order stops when a batch set aside for it is quarantined, recalled, archived, expired, or has no confirmed expiry, or when an administrator reports a problem. The batch check runs when stock staff block a batch, in the background job, and again when anyone tries to move the order on.

While stopped, only these are possible:

- **Resume:** the problem is over. The order returns to the stage it stopped in.
- **Use other stock:** other batches of the same ingredients are set aside. Only for a blocked batch whose ingredients were not issued. Nothing is ever replaced by another ingredient.
- **Cancel.**

The staff note names the batch. The customer reads only that there is a problem.

## Orders from before Phase 9

They keep their embedded history, which is shown before newer events. Cash that was `pending` shows as pending collection. Their stock and slot rules are followed as they were.
