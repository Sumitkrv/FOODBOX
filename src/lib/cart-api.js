// Every request about the cart. The API decides on prices, stock, and coupons.
import { ApiError, privateGet, privateWrite } from "./auth-client.js";
import { requestItems } from "./guest-cart.js";

/** Reasons that stop a choice. A new price or content only needs the customer's look. */
const decisions = ["REVIEW_REQUIRED", "PRICE_CHANGED"];
export const blockerOf = (line) => line.issues.find(({ code }) => !decisions.includes(code)) ?? null;

/** The product page is out of date when the API refuses a choice for one of these reasons. */
export const showsOldCatalogue = ({ status, code }) => status === 404 || ["STOCK_UNAVAILABLE", "STOCK_UNKNOWN", "INVALID_SELECTION",
  "PRODUCT_UNAVAILABLE", "VARIANT_UNAVAILABLE", "ADD_ON_UNAVAILABLE", "UNKNOWN_AVAILABILITY", "INSUFFICIENT_STOCK"].includes(code);

export function requirePossible(line) {
  const blocker = blockerOf(line);
  if (blocker) throw new ApiError(409, blocker.code, `${line.kit.name} — ${blocker.message}`);
}

async function preview(body, signal) {
  const send = () => privateWrite("/cart/preview", "POST", body, { signal });
  try {
    return await send();
  } catch (error) {
    // Cookies of a session that ended. The API has just removed them, so now this is a guest.
    if (error.status !== 401) throw error;
    return send();
  }
}

/** Prices a guest cart. Too many coupon attempts must not take the whole cart away. */
export async function previewCart(body, signal) {
  try {
    return await preview(body, signal);
  } catch (error) {
    if (error.code !== "RATE_LIMITED" || !body.couponCode) throw error;
    const { couponCode, ...rest } = body;
    const view = await preview(rest, signal);
    return { ...view, canCheckout: false, coupon: { code: couponCode, applied: false, reason: "RATE_LIMITED", message: "The coupon could not be checked. Try again in a few minutes." } };
  }
}

export const readCart = (signal) => privateGet("/cart", { signal });
export const mergeGuestItems = ({ key, items }) => privateWrite("/cart/merge", "POST", { items: requestItems(items) }, { idempotencyKey: key });
