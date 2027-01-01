// The vocabulary and limits of addresses, delivery, and checkout. A unit test compares it with the frontend labels.
export const addressLabels = Object.freeze(["HOME", "WORK", "OTHER"]);
export const maxAddresses = 20;
export const postalCodePattern = /^[1-9]\d{5}$/;

export const weekdays = Object.freeze(["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]);
export const recordStates = Object.freeze(["active", "inactive", "archived"]);
export const maxZonePins = 500;
export const maxClosedDates = 60;
export const maxSlotCapacity = 10_000;
/** What an administrator can list. "upcoming" leaves out archived slots and slots that are over. */
export const slotViews = Object.freeze(["upcoming", "past", "inactive", "archived"]);

/** Whether FOODBOX delivers to a well-formed PIN code. A malformed one is the error INVALID_PIN. */
export const serviceStates = Object.freeze(["SERVICEABLE", "NOT_SERVICEABLE", "TEMPORARILY_UNAVAILABLE"]);
export const slotAvailabilities = Object.freeze(["AVAILABLE", "FULL", "CLOSED", "UNAVAILABLE"]);
export const dateAvailabilities = Object.freeze([...slotAvailabilities, "NO_DELIVERY", "NO_SLOTS"]);

/** One prepared customer order takes one unit of a slot, whatever its number of kits or servings. */
export const unitsPerOrder = 1;
export const slotReservationStates = Object.freeze(["HELD", "COMMITTED", "RELEASED", "EXPIRED", "INVALIDATED"]);
/** Only HELD keeps anything reserved. CONSUMED means that an order took the reservations over. */
export const checkoutStates = Object.freeze(["HELD", "CANCELLED", "EXPIRED", "INVALIDATED", "CONSUMED"]);
export const checkoutEndings = Object.freeze({
  CUSTOMER_CANCELLED: "You cancelled this checkout.",
  TIME_RAN_OUT: "The time to finish this checkout ran out.",
  REPLACED: "You prepared a newer checkout.",
  CART_CHANGED: "Your cart changed after you prepared this checkout.",
  ADDRESS_CHANGED: "The delivery address changed after you prepared this checkout.",
  DELIVERY_UNAVAILABLE: "We cannot deliver to this address at the moment.",
  SLOT_UNAVAILABLE: "The delivery window you chose is no longer offered.",
  ITEM_UNAVAILABLE: "Something in your cart can no longer be prepared as you chose it.",
  COUPON_UNAVAILABLE: "Your coupon can no longer be used.",
  DETAILS_CHANGED: "A price or another detail changed after you prepared this checkout.",
  ORDER_CANCELLED: "The order of this checkout was cancelled.",
  SUBSCRIPTION_CHANGED: "Your subscription changed after this checkout was prepared.",
});
export const taxModes = Object.freeze(["inclusive", "additional"]);
