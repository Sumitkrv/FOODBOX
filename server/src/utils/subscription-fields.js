// The vocabulary of weekly menus, meal boxes, and subscriptions. A unit test compares it with `src/lib/subscription-labels.js`.
export const menuStatuses = Object.freeze(["DRAFT", "SCHEDULED", "PUBLISHED", "CLOSED", "ARCHIVED"]);
export const planStatuses = Object.freeze(["DRAFT", "PUBLISHED", "ARCHIVED"]);
export const pricingStrategies = Object.freeze(["FIXED", "PER_MEAL", "PER_SERVING"]);
export const frequencies = Object.freeze(["WEEKLY", "FORTNIGHTLY", "MONTHLY"]);
export const billingModes = Object.freeze(["MANUAL_RENEWAL", "AUTO_RENEWAL"]);

export const maxBoxMeals = 21;
export const maxMenuEntries = 60;
export const maxCartBoxes = 3;
/** The most lines that one order can have. */
export const maxOrderLines = 50;
/** Running subscriptions that one customer may have. */
export const maxSubscriptions = 5;
/** Days between an automatic charge and its delivery, and how long before the charge the food is held. */
export const chargeLeadDays = 3;
export const chargeHoldHours = 48;
/** How many payments an automatic subscription is authorised for: about a year. */
export const autoPayments = Object.freeze({ WEEKLY: 52, FORTNIGHTLY: 26, MONTHLY: 12 });

/** Every allowed change of a subscription. Nothing else is possible. */
export const subscriptionTransitions = Object.freeze({
  AWAITING_AUTHORIZATION: ["ACTIVE", "CANCEL_REQUESTED", "CANCELLED", "RECONCILIATION_REQUIRED"],
  ACTIVE: ["PAUSE_REQUESTED", "PAUSED", "PAST_DUE", "CANCEL_REQUESTED", "CANCELLED", "COMPLETED", "RECONCILIATION_REQUIRED"],
  PAUSE_REQUESTED: ["PAUSED", "ACTIVE", "PAST_DUE", "CANCEL_REQUESTED", "CANCELLED", "RECONCILIATION_REQUIRED"],
  PAUSED: ["ACTIVE", "PAST_DUE", "CANCEL_REQUESTED", "CANCELLED", "COMPLETED", "RECONCILIATION_REQUIRED"],
  PAST_DUE: ["ACTIVE", "PAUSE_REQUESTED", "PAUSED", "CANCEL_REQUESTED", "CANCELLED", "COMPLETED", "RECONCILIATION_REQUIRED"],
  CANCEL_REQUESTED: ["CANCELLED", "ACTIVE", "PAUSED", "PAST_DUE", "AWAITING_AUTHORIZATION", "RECONCILIATION_REQUIRED"],
  RECONCILIATION_REQUIRED: ["ACTIVE", "PAUSED", "PAST_DUE", "CANCEL_REQUESTED", "CANCELLED", "COMPLETED"],
  CANCELLED: [],
  COMPLETED: [],
});
export const subscriptionStatuses = Object.freeze(Object.keys(subscriptionTransitions));
export const endedSubscriptions = Object.freeze(["CANCELLED", "COMPLETED"]);

/** Every allowed change of one delivery cycle. */
export const cycleTransitions = Object.freeze({
  UPCOMING: ["SELECTION_REQUIRED", "LOCKED", "AWAITING_PAYMENT", "ORDER_CONFIRMED", "SKIPPED", "EXPIRED", "FAILED", "RECONCILIATION_REQUIRED"],
  SELECTION_REQUIRED: ["UPCOMING", "LOCKED", "SKIPPED", "EXPIRED", "FAILED", "RECONCILIATION_REQUIRED"],
  LOCKED: ["UPCOMING", "SELECTION_REQUIRED", "AWAITING_PAYMENT", "ORDER_CONFIRMED", "SKIPPED", "EXPIRED", "FAILED", "RECONCILIATION_REQUIRED"],
  AWAITING_PAYMENT: ["UPCOMING", "LOCKED", "ORDER_CONFIRMED", "SKIPPED", "EXPIRED", "FAILED", "RECONCILIATION_REQUIRED"],
  SKIPPED: ["UPCOMING", "RECONCILIATION_REQUIRED"],
  FAILED: ["UPCOMING", "LOCKED", "AWAITING_PAYMENT", "ORDER_CONFIRMED", "EXPIRED", "RECONCILIATION_REQUIRED"],
  EXPIRED: ["RECONCILIATION_REQUIRED"],
  RECONCILIATION_REQUIRED: ["ORDER_CONFIRMED", "FAILED", "EXPIRED"],
  ORDER_CONFIRMED: [],
});
export const cycleStatuses = Object.freeze(Object.keys(cycleTransitions));
/** A cycle in one of these can still become an order. */
export const openCycles = Object.freeze(["UPCOMING", "SELECTION_REQUIRED", "LOCKED", "AWAITING_PAYMENT", "FAILED"]);

export const cycleReasons = Object.freeze({
  CUSTOMER_SKIPPED: "You skipped this delivery.",
  PAUSED: "The subscription was paused.",
  CANCELLED: "The subscription was cancelled.",
  SELECTION_MISSED: "The time to choose meals passed. Nothing was charged.",
  PAYMENT_MISSED: "This box was not paid for in time. Nothing was charged.",
  NO_MENU: "No weekly menu was published for this week.",
  NO_WINDOW: "No delivery window at your preferred time is open for this date.",
  MEALS_UNAVAILABLE: "A chosen meal can no longer be prepared. Choose again.",
  NOT_DELIVERABLE: "We cannot deliver to this address for this date.",
  AGREEMENT_CHANGED: "The agreed price can no longer be applied to this box.",
  SCHEDULE_CHANGED: "Your delivery schedule changed, so this date is no longer on it.",
  CHARGE_FAILED: "The payment for this box did not succeed.",
  UNFULFILLABLE_PAYMENT: "Money arrived for a box that cannot be delivered. It will be returned by the shop.",
});

/**
 * What the customer agrees to when subscribing. A change of these words needs a new version, so that
 * each consent record says which words were shown.
 */
export const subscriptionTerms = Object.freeze({
  version: "2026-12-1",
  manual: [
    "Each box is paid for separately. Nothing is charged automatically.",
    "Delivery fees and taxes are those of the day you pay, and are shown before you pay.",
    "Choose your meals before the selection deadline of the week. A box that is not paid in time is not sent.",
  ],
  automatic: [
    "The amount shown is charged automatically through Razorpay before each delivery, until you cancel or the agreed number of payments is made.",
    "The amount does not change. Meals with a surcharge, extras, and coupons are not available with automatic payment.",
    "A single delivery cannot be skipped. To stop a charge, pause or cancel before Razorpay starts the payment; a charge that is already under way can still go through.",
  ],
  cancellation: [
    "Cancelling stops future boxes and future charges.",
    "Orders that are already confirmed stay, and follow the normal order cancellation rules. Cancelling a subscription refunds nothing by itself.",
  ],
});
