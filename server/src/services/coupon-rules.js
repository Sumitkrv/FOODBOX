import { sumMinor } from "./pricing.js";

/*
 * The rules of a coupon, without a database. Everything works on lines that the API priced itself:
 * `{ id, lineAmountMinor, productId, categoryIds }`. A line without a valid price has no amount.
 */

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** A share in hundredths of a percent, rounded half up to a whole paisa. */
export function basisPoints(amountMinor, rate) {
  return Number((BigInt(amountMinor) * BigInt(rate) + 5000n) / 10000n);
}

export function couponPhase({ status, startsAt, expiresAt }, now = new Date()) {
  if (status === "archived") return "archived";
  if (new Date(expiresAt) <= now) return "expired";
  if (status !== "active") return "inactive";
  return new Date(startsAt) > now ? "scheduled" : "running";
}

/** Product and category lists are a union: a line counts when either list names it. */
export function eligibleLines({ products = [], categories = [] }, lines) {
  const priced = lines.filter(({ lineAmountMinor }) => lineAmountMinor > 0);
  if (!products.length && !categories.length) return priced;
  const listed = new Set(products.map(String)), groups = new Set(categories.map(String));
  return priced.filter(({ productId, categoryIds = [] }) => listed.has(String(productId)) || categoryIds.some((id) => groups.has(String(id))));
}

/** Never more than the eligible amount, so a total cannot become negative. */
export function discountFor({ discountType, amountMinor, discountBasisPoints, maxDiscountMinor }, eligibleMinor) {
  const discount = discountType === "fixed" ? amountMinor : basisPoints(eligibleMinor, discountBasisPoints);
  return Math.min(eligibleMinor, discount, maxDiscountMinor ?? eligibleMinor);
}

/**
 * Splits a discount over lines in proportion to their amounts. Every share is rounded down first.
 * The paise that are left go one by one to the lines that lost the most by rounding, and to the
 * earlier line when two lost the same. The shares always add up to the discount exactly.
 */
export function allocateDiscount(lines, discountMinor) {
  const total = BigInt(sumMinor(lines.map(({ lineAmountMinor }) => lineAmountMinor)));
  if (!total || !discountMinor) return new Map(lines.map(({ id }) => [id, 0]));
  if (BigInt(discountMinor) > total) throw new RangeError("A discount cannot exceed the lines it belongs to.");
  const shares = lines.map(({ id, lineAmountMinor }, index) => {
    const exact = BigInt(discountMinor) * BigInt(lineAmountMinor);
    return { id, index, share: Number(exact / total), rest: exact % total };
  });
  let left = discountMinor - shares.reduce((sum, { share }) => sum + share, 0);
  for (const entry of [...shares].sort((a, b) => a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1)) {
    if (!left) break;
    entry.share += 1;
    left -= 1;
  }
  return new Map(shares.map(({ id, share }) => [id, share]));
}

const refused = (reason, message) => ({ reason, message });

/**
 * Whether a coupon counts for these lines, and how much. `usage` holds the recorded uses: `total`,
 * `customer`, and `hasOrdered`. Returns either `problem` or the discount with its share per line.
 */
export function evaluateCoupon(coupon, lines, { signedIn, usage = {}, now = new Date() }) {
  const phase = coupon && couponPhase(coupon, now);
  // The same answer for a wrong code, a draft, and a future promotion. Otherwise guessing would find them.
  const problem = phase === "expired" && coupon.status === "active" ? refused("EXPIRED", "This coupon has expired.")
    : phase !== "running" ? refused("UNAVAILABLE", "This code cannot be used. Check the spelling, or it may no longer be active.")
      : !signedIn && (coupon.perCustomerLimit || coupon.firstOrderOnly) ? refused("SIGN_IN_REQUIRED", "Sign in to use this coupon.") : null;
  if (problem) return { problem };

  const eligible = eligibleLines(coupon, lines);
  const eligibleMinor = sumMinor(eligible.map(({ lineAmountMinor }) => lineAmountMinor));
  if (!eligible.length) return { problem: refused("NO_ELIGIBLE_ITEMS", "Nothing in your cart is part of this offer.") };
  if (eligibleMinor < coupon.minimumSubtotalMinor) {
    return { problem: refused("MINIMUM_NOT_MET", `This coupon needs at least ${money.format(coupon.minimumSubtotalMinor / 100)} of eligible meal kits.`) };
  }
  if (coupon.firstOrderOnly && usage.hasOrdered) return { problem: refused("FIRST_ORDER_ONLY", "This coupon is only for a first order.") };
  if (coupon.perCustomerLimit && usage.customer >= coupon.perCustomerLimit) return { problem: refused("CUSTOMER_LIMIT", "You have already used this coupon.") };
  if (coupon.totalLimit && usage.total >= coupon.totalLimit) return { problem: refused("USED_UP", "This coupon has been used up.") };

  const discountMinor = discountFor(coupon, eligibleMinor);
  return { eligibleMinor, discountMinor, shares: allocateDiscount(eligible, discountMinor) };
}
