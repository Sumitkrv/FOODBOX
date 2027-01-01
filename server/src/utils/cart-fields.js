// The vocabulary and limits of carts, coupons, and wishlists. A unit test compares it with the frontend.
export const maxCartLines = 50;
export const maxWishes = 200;

/**
 * What can be wrong with a cart line, the most serious first. A line takes the state of its first
 * issue, and VALID has none. Every other state stops the checkout until the customer decides.
 */
export const lineStates = Object.freeze([
  "PRODUCT_UNAVAILABLE", "VARIANT_UNAVAILABLE", "ADD_ON_UNAVAILABLE", "QUANTITY_LIMIT", "UNKNOWN_AVAILABILITY",
  "INSUFFICIENT_STOCK", "REVIEW_REQUIRED", "PRICE_CHANGED", "VALID",
]);
export const cartIssues = Object.freeze(["ITEMS_NEED_ATTENTION", "SHARED_INGREDIENTS", "COUPON_REJECTED", "ORDER_TOO_LARGE"]);
export const mergeResults = Object.freeze(["accepted", "changed", "rejected"]);
export const mergeProblems = Object.freeze([...lineStates.slice(0, 6), "CART_LIMIT", "BOX_MEAL"]);

/** Why a coupon gives no discount. UNAVAILABLE covers unknown codes too, so that nobody can tell them apart. */
export const couponProblems = Object.freeze([
  "UNAVAILABLE", "EXPIRED", "SIGN_IN_REQUIRED", "NO_ELIGIBLE_ITEMS", "MINIMUM_NOT_MET", "USED_UP", "CUSTOMER_LIMIT", "FIRST_ORDER_ONLY",
]);
/** Where a coupon stands now, worked out from its status and its dates. */
export const couponPhases = Object.freeze(["running", "scheduled", "expired", "inactive", "archived"]);
export const redemptionStates = Object.freeze(["HELD", "CONFIRMED", "RELEASED"]);
