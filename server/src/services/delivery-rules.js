import { dayAfter, dayOf, weekdayOf } from "../utils/india-time.js";
import { basisPoints } from "./coupon-rules.js";
import { sumMinor } from "./pricing.js";

/*
 * The rules of delivery and of the final amount, without a database. Dates are calendar dates in
 * India, and every decision takes the time of the server as `now`.
 */

/* ---------- Dates and slots ---------- */

/** The first and last date that can be booked. A horizon of 7 means today and the next 7 days. */
export const bookableDays = (horizonDays, now = new Date()) => Array.from({ length: horizonDays + 1 }, (_, index) => dayAfter(dayOf(now), index));

export const deliversOn = ({ deliveryDays, closedDates = [] }, day) => deliveryDays.includes(weekdayOf(day)) && !closedDates.includes(day);

/** Bookings end at the cutoff of the slot, or earlier when the area needs a longer lead time. */
export const closesAt = ({ startsAt, cutoffAt }, { leadTimeMinutes }) => new Date(Math.min(+cutoffAt, +startsAt - leadTimeMinutes * 60_000));

export const freeCapacity = ({ capacity, heldCapacity, committedCapacity }) => Math.max(0, capacity - heldCapacity - committedCapacity);

/** What a customer can do with a slot right now. `own` is set when this customer already holds a place in it. */
export function slotAvailability(slot, zone, { now = new Date(), horizonDays, own = false }) {
  const today = dayOf(now);
  if (slot.status !== "active" || zone.status !== "active" || zone.paused || !deliversOn(zone, slot.date)) return "UNAVAILABLE";
  if (slot.date > dayAfter(today, horizonDays)) return "UNAVAILABLE";
  if (closesAt(slot, zone) <= now) return "CLOSED";
  return freeCapacity(slot) > 0 || own ? "AVAILABLE" : "FULL";
}

/** One answer for a whole date, from the answers of its slots. */
export function dateAvailability(day, zone, states) {
  if (!deliversOn(zone, day)) return "NO_DELIVERY";
  if (!states.length) return "NO_SLOTS";
  return ["AVAILABLE", "FULL", "CLOSED"].find((state) => states.includes(state)) ?? "UNAVAILABLE";
}

/* ---------- Amounts ---------- */

/**
 * The delivery charge. The minimum order and the free delivery both look at the meal kits before a
 * coupon, so a discount never takes free delivery away or blocks an order. Free delivery covers the
 * fee of the area. A surcharge that was set for one slot stays.
 */
export function deliveryCharge(zone, slot, subtotalMinor) {
  const free = Number.isInteger(zone.freeDeliveryFromMinor) && subtotalMinor >= zone.freeDeliveryFromMinor;
  const baseFeeMinor = free ? 0 : zone.baseFeeMinor, surchargeMinor = slot.surchargeMinor ?? 0;
  return {
    baseFeeMinor, surchargeMinor, free, deliveryMinor: sumMinor([baseFeeMinor, surchargeMinor]),
    missingMinor: Math.max(0, zone.minimumSubtotalMinor - subtotalMinor),
  };
}

/** The tax inside an amount that already contains it, rounded half up to a whole paisa. */
export function includedTax(amountMinor, rate) {
  const divisor = 10_000n + BigInt(rate);
  return Number((BigInt(amountMinor) * BigInt(rate) * 2n + divisor) / (divisor * 2n));
}

/**
 * The amounts of a checkout. `tax.mode` says how the shop's prices are meant. "inclusive": they
 * contain the tax already, and nothing is added. "additional": the tax is added to the discounted
 * meal kits and to the delivery, each at its own rate.
 */
export function checkoutAmounts({ subtotalMinor, discountMinor = 0, deliveryMinor, couponCode, tax }) {
  const goodsMinor = subtotalMinor - discountMinor;
  const added = tax.mode === "additional";
  const taxMinor = added ? basisPoints(goodsMinor, tax.itemBps) + basisPoints(deliveryMinor, tax.deliveryBps) : 0;
  const known = !added && Number.isInteger(tax.itemBps) && Number.isInteger(tax.deliveryBps);
  return {
    currency: "INR", subtotalMinor, discountMinor, deliveryMinor, taxMinor, totalMinor: sumMinor([goodsMinor, deliveryMinor, taxMinor]), taxMode: tax.mode,
    ...(known && { includedTaxMinor: includedTax(goodsMinor, tax.itemBps) + includedTax(deliveryMinor, tax.deliveryBps) }),
    ...(discountMinor > 0 && couponCode && { couponCode }),
  };
}
