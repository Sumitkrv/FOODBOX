# 41. Addresses and delivery slots

Built in Phase 8. Areas and fees are in [40](40-DELIVERY-SERVICEABILITY.md).

## Addresses

A signed-in user saves up to 20 addresses, in the dashboard (**Saved Addresses**) or during checkout.

| Field | Required | Limit |
| --- | --- | --- |
| Recipient name | Yes | 100 characters. Any letters and marks |
| Phone number | Yes | Stored in international form |
| Flat, house, or building | Yes | 120 |
| Street or area | Yes | 160 |
| Second line, locality, landmark | No | 160, 120, 120 |
| PIN code, city, state | Yes | |
| Country | Fixed | India (`IN`) |
| Delivery instructions | No | 300 |
| Label | No | Home, Work, or Other with an own name |

- `98765 43210`, `098765-43210`, `0091 98765 43210`, and `+91 (98765) 43210` are all stored as `+919876543210`. This checks how a number is written, **not whose it is**.
- No identity document and no location is asked for.
- Addresses are never written to browser storage.

### Default address

The first address becomes the default. A database index allows only one default per user. Removing the default makes the oldest remaining address the default. All changes of one user's addresses run one after another in transactions.

### Changes

| Rule | Reply |
| --- | --- |
| Only the owner can read or change an address | `404 ADDRESS_NOT_FOUND` for anyone else |
| An edit needs the version that was read | `409 ADDRESS_CHANGED` |
| A 21st address | `422 ADDRESS_LIMIT` |
| An address of an active subscription | `409 ADDRESS_IN_USE` |
| Removing | The record is archived, not deleted |

Editing a delivery field, or removing the address, ends an open checkout that goes there (see [43](43-CHECKOUT-TRANSACTIONS-AND-RESERVATIONS.md#what-ends-a-checkout)). Changing only the label or the default does not. Orders and checkouts keep their own copy, so later edits never change them.

Endpoints: `GET`, `POST /users/me/addresses`; `GET`, `PATCH`, `DELETE /users/me/addresses/:id`; `PUT /users/me/addresses/:id/default`.

## Delivery slots

A slot (`DeliverySlot`) is one window of one area on one date.

| Field | Meaning |
| --- | --- |
| Date | The calendar date in India (`Asia/Kolkata`) |
| Start, end, cutoff | Moments in UTC. The cutoff is at or before the start |
| Capacity | In **orders**, not kits or servings. One order takes one place |
| Held, committed | Places of open checkouts and of orders. Only `services/slot-holds.js` changes them |
| Surcharge | Added to the delivery fee |
| State | `active`, `inactive`, or `archived`. Nothing is deleted |

An area cannot have the same window twice.

### When a slot can be booked

Bookings close at the **earlier** of the cutoff of the slot and the start minus the preparation time of the area. The server's clock decides, never the device's.

The next `DELIVERY_BOOKING_HORIZON_DAYS` days can be booked: 7 means today and the 7 days after it.

`GET /api/v1/delivery/slots?pincode=…&date=YYYY-MM-DD` returns the calendar, and with a date its windows. It only reads.

| Window | Meaning |
| --- | --- |
| `AVAILABLE` | A place is free, or this customer holds it already |
| `FULL` | All places are held or taken |
| `CLOSED` | The booking time passed |
| `UNAVAILABLE` | Switched off, or the area does not deliver then |

A date also answers `NO_DELIVERY` (not a delivery day) or `NO_SLOTS` (nothing set up). The website selects nothing by itself and never moves a choice to another date.

A past date or one beyond the horizon answers `422 INVALID_WINDOW`.

## Slot administration

**Admin > Delivery Slots** (`/admin/delivery-slots`).

- **One slot:** area, date, start and end time, capacity, booking cutoff in minutes before the start, surcharge.
- **Many days at once:** a date range of up to three months, weekdays, and up to 12 daily windows. At most 300 slots in one run. Running it again adds only what is missing. A slot that exists is left as it is, also when it was edited, switched off, or archived.
- Capacity cannot go below the places that are held or taken. Times cannot move once a place is taken (`409 SLOT_BOOKED`).
- A slot with orders that is still ahead cannot be archived. Switch it off to stop new bookings.
- Switching off a slot with open checkouts needs confirmation, as for areas.

Slots created before Phase 8 need [one conversion](10-DATABASE-SETUP.md#update-delivery-slots-from-an-earlier-version).
