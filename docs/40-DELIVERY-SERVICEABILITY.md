# 40. Delivery serviceability, fees, and tax

Where FOODBOX delivers, and what delivery costs. Built in Phase 8. Times of delivery are in [41](41-ADDRESS-AND-DELIVERY-SLOTS.md), and the checkout in [42](42-CHECKOUT-ARCHITECTURE.md).

**The project contains no delivery areas.** Until an administrator creates and activates one, every PIN code is not serviceable. The sample area of the development seed is made up and labelled as such.

## Delivery areas

An area (`DeliveryZone`) is a list of PIN codes with its own rules. Only **active** areas count.

| Field | Meaning |
| --- | --- |
| Name | For the team. Customers never see it |
| PIN codes | 1 to 500, six digits, not starting with 0 |
| City, state | Optional, shown to customers |
| Delivery fee | Whole paise. 0 means free |
| Smallest order | Optional. In meal kits, before a coupon |
| Free delivery from | Optional. In meal kits, before a coupon |
| Preparation time | Minutes that must lie between a booking and the delivery, up to 7 days |
| Delivery days | Weekdays on which the area is served |
| Closed dates | Up to 60 single dates without deliveries |
| Paused, note | A short problem. The area stays known, and customers read the note |
| State | `inactive` (new areas), `active`, or `archived`. Nothing is deleted |

A PIN code belongs to **one active area**. A unique index of the database refuses a second one, and the API answers `409 PIN_OVERLAP` with the name of the other area.

## The PIN check

`GET /api/v1/delivery/serviceability?pincode=400001` is public and only reads. It reserves nothing.

| Answer | Meaning |
| --- | --- |
| `422 INVALID_PIN` | Not a six-digit PIN code |
| `NOT_SERVICEABLE` | No active area has it |
| `TEMPORARILY_UNAVAILABLE` | Its area is paused. The note is the message |
| `SERVICEABLE` | Delivered. With fee, smallest order, free-delivery amount, and the first open date if there is one |

`SERVICEABLE` with `slotsAvailable: false` means the area is served, but no window is open right now.

The website asks in the header, on the product page, in the cart, and in the checkout. It keeps **only the PIN code** in the browser (`foodbox-delivery-pin`). It never asks for the location of the device, and no address is turned into coordinates. The check is a help for choosing: at checkout the PIN code of the saved address decides.

Both delivery endpoints share a limit of 90 requests per minute for each IP address.

## Fees

```
delivery = area fee (0 when the meal kits reach the free-delivery amount) + surcharge of the chosen window
```

- Both amounts of an area look at the meal kits **before** a coupon, so a discount never takes free delivery away or blocks an order.
- A surcharge of a window stays, also with free delivery.
- Below the smallest order, the quote answers `422 MINIMUM_ORDER` and says how much is missing.
- There is no distance-based fee.

## Tax

FOODBOX does not know the tax rules of the business, so there is **no default**.

| `CHECKOUT_TAX_MODE` | Effect |
| --- | --- |
| Empty | No quote and no checkout: `503 CHECKOUT_NOT_CONFIGURED`. The cart still works |
| `inclusive` | Prices already contain tax. Nothing is added. With both rates set, the tax inside the total is also shown |
| `additional` | Tax is added to the discounted meal kits and to delivery, each at its own rate. Both rates are required |

Rates are in basis points, and rounding is half up to a whole paisa. See [settings](11-ENVIRONMENT-CONFIGURATION.md). The business must confirm the mode, the rates, and what an invoice must show before real orders.

## Example

| Amount | Value |
| --- | --- |
| Meal kits | ₹537.00 |
| Coupon, 10% | −₹53.70 |
| Delivery | ₹49.00 |
| Tax (`inclusive`) | ₹0.00 added |
| **Total** | **₹532.30** |

## Administration

**Admin > Delivery Areas** (`/admin/delivery-zones`). Endpoints are in the [API contract](05-API-CONTRACT.md#delivery-administration).

Switching an area off, pausing it, or removing a PIN code would end checkouts that rely on it. The change is then refused with `409 CHECKOUTS_ACTIVE`, which says how many customers it concerns. The administrator can wait, or confirm (`endCheckouts: true`). The carts of those customers stay. Every change is written to the audit log.

## Not built

One kitchen is assumed. There are no several warehouses, delivery routes, distance rules, geocoding, or agents.
