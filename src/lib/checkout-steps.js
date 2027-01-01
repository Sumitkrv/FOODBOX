// The decisions of the checkout page that need no browser. The API makes every one of them again.
import { priceText } from "./money.js";

export const steps = ["Address", "Delivery time", "Review", "Confirm"];
export const sessionPattern = /^[a-f0-9]{24}$/;

/** Which step can solve a problem: 0 the address, 1 the time, and "cart" the cart page. */
export function stepFor(code) {
  if (["ADDRESS_NOT_FOUND", "NOT_SERVICEABLE", "DELIVERY_PAUSED"].includes(code)) return 0;
  if (code === "SLOT_UNAVAILABLE") return 1;
  return ["CART_REVIEW_REQUIRED", "STOCK_UNAVAILABLE", "STOCK_UNKNOWN", "INVALID_COUPON", "MINIMUM_ORDER", "EMPTY_CART", "CART_CHANGED"].includes(code) ? "cart" : null;
}

const amounts = [["subtotalMinor", "Meal kits"], ["discountMinor", "Discount"], ["deliveryMinor", "Delivery"], ["taxMinor", "Tax"], ["totalMinor", "Total"]];

/** What is different between the quote a customer read and the current one, in words. */
export function quoteChanges(before, after) {
  const changes = amounts.filter(([field]) => before.pricing[field] !== after.pricing[field]).map(([field, label]) => `${label}: ${priceText(before.pricing[field])} is now ${priceText(after.pricing[field])}`);
  const text = (value) => JSON.stringify(value);
  if (text(before.address) !== text(after.address)) changes.push("The delivery address was edited");
  if (before.slot.startsAt !== after.slot.startsAt || before.slot.endsAt !== after.slot.endsAt) changes.push("The delivery window has other times");
  if (!changes.length) changes.push("A detail of your meal kits was updated");
  return changes;
}

/**
 * How long a hold still lasts. Both times come from the API, so a wrong clock in the browser changes
 * nothing. `elapsed` is the time since the answer arrived.
 */
export const timeLeft = ({ expiresAt, serverTime }, elapsed) => Date.parse(expiresAt) - Date.parse(serverTime) - elapsed;
export const nearlyOver = 2 * 60_000;
