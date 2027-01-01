// Words for the states of a cart. A unit test compares the codes with the API.
export const lineStates = [
  ["PRODUCT_UNAVAILABLE", "No longer offered"], ["VARIANT_UNAVAILABLE", "Size not offered"], ["ADD_ON_UNAVAILABLE", "Extra not offered"], ["QUANTITY_LIMIT", "Too many kits"],
  ["UNKNOWN_AVAILABILITY", "Stock not confirmed"], ["INSUFFICIENT_STOCK", "Not enough stock"], ["REVIEW_REQUIRED", "Changed, please review"], ["PRICE_CHANGED", "New price"], ["VALID", "Available"],
];
export const couponPhases = [["running", "Running"], ["scheduled", "Scheduled"], ["inactive", "Inactive"], ["expired", "Expired"], ["archived", "Archived"]];
/** What a customer can do about a coupon that gives nothing right now. */
export const couponReasons = ["UNAVAILABLE", "EXPIRED", "SIGN_IN_REQUIRED", "NO_ELIGIBLE_ITEMS", "MINIMUM_NOT_MET", "USED_UP", "CUSTOMER_LIMIT", "FIRST_ORDER_ONLY"];
