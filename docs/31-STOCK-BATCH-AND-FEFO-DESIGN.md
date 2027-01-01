# 31. Stock batches and FEFO

A batch is one delivery of one ingredient. FEFO means "first expired, first out": the batch that expires first is used first.

## Batch fields

| Field | Rule |
| --- | --- |
| `reference` | Unique. Made by FOODBOX, such as `FB-261229-1A2B3C4D`, unless staff enter their own |
| `lotNumber` | The supplier's number. It can repeat, so it never identifies a batch |
| `ingredient`, `supplier`, `unit`, dates, cost | Fixed when the batch is received |
| `receivedMilli` | What was delivered. Never changes |
| `onHandMilli`, `reservedMilli` | The two balances. Reserved is never more than on hand |
| `costMinor` | Price of the whole delivery in paise. Empty means unknown, not free |
| `expiresOn`, `expiresAt` | The date on the package, and the first moment after that day in India |
| `status` | `AVAILABLE`, `QUARANTINED`, `RECALLED`, or `ARCHIVED` |

A wrong date or cost is not edited. Take the batch to zero with an adjustment and receive it again, so the history stays true.

## Expiry rules

- A batch can be used until the end of its expiry date, India time.
- An ingredient is **tracked** by default: every batch needs a date. FOODBOX does not suggest one.
- Only an ingredient marked **non-expiring** may have batches without a date. That setting needs a note naming the source.
- A tracked batch without a date is blocked (`EXPIRY_UNKNOWN`).
- Stock that has already expired cannot be received.
- An order needs food that lasts until its delivery window ends. A batch that expires earlier is skipped.

## Which batch is used

1. Keep batches of the ingredient that are `AVAILABLE`, not expired at the needed moment, and have free stock.
2. Sort by expiry, then by delivery time, then by ID. Batches without a date come last.
3. Take from the first batch and continue with the next one until the need is covered.
4. If any ingredient is short, use nothing. A partial reservation is never made.

**Example.** An order needs 800 g of paneer.

| Batch | Expires | Free | Taken |
| --- | --- | --- | --- |
| A | 3 January | 500 g | 500 g |
| B | 6 January | 600 g | 300 g |
| C (quarantined) | 2 January | 900 g | Nothing |

The index `allocation_order` holds only available batches with stock, already in this order.

## Status changes

```mermaid
stateDiagram-v2
  [*] --> AVAILABLE: received
  AVAILABLE --> QUARANTINED
  QUARANTINED --> AVAILABLE: reopened, if not expired
  AVAILABLE --> RECALLED
  QUARANTINED --> RECALLED
  AVAILABLE --> ARCHIVED: empty
  QUARANTINED --> ARCHIVED: empty
  RECALLED --> ARCHIVED: empty
```

- Every change needs a reason. A recalled batch never becomes available again.
- "Expired" and "used up" are not statuses. They follow from the date and the balance, so nobody has to set them.
- Quarantine and recall end temporary holds on the batch. Orders keep their reservation, are listed under **Needs a decision**, and are stopped until an administrator gives them other stock or cancels them.

## Ledger

Each movement stores the change, both balances before and after, the person or service, the reason, the operation ID, and the time.

| Type | On hand | Reserved |
| --- | --- | --- |
| `RECEIPT` | + | |
| `RESERVATION` | | + |
| `RELEASE` | | − |
| `CONSUMPTION` | − | − |
| `POSITIVE_ADJUSTMENT`, `NEGATIVE_ADJUSTMENT` | + or − | |
| `WASTE` | − | |
| `QUARANTINE`, `RECALL`, `STATUS_CHANGE` | No change | No change |

- The balance and its movement are saved in one transaction.
- A movement cannot be changed or deleted through the application. The model refuses it, and no route exists. Someone with direct database access could still do it, so limit that access.
- A mistake is corrected with a new movement.
