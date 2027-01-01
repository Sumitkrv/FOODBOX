import { CheckoutSession, InventoryReservation, StockBatch } from "../models/index.js";
import { checkoutOf, checkoutService, expireCheckout, invalidateCheckout } from "./checkout-holds.js";
import { reconcileCheckout } from "./checkout.js";
import { expireReservation, invalidateReservation } from "./reservations.js";

/*
 * Repeated work that ends holds. What is due is read from the database each time. Several servers may
 * run it at once: only one of them can end a hold. An ingredient hold that belongs to a checkout always
 * ends through its checkout, so the slot and the coupon are released in the same transaction.
 */

async function each(records, work, onError) {
  let done = 0;
  for (const record of records) {
    try {
      if (await work(record)) done += 1;
    } catch (error) {
      // The next round tries again, because the record still matches the search.
      onError?.(error, record._id);
    }
  }
  return done;
}

const ended = async (result) => !(await result).replayed;

/** Ends overdue checkouts, then those that no longer match the shop, such as after a new price. */
export async function sweepCheckouts({ config, limit = 200, onError } = {}) {
  const due = await CheckoutSession.find({ status: "HELD", expiresAt: { $lte: new Date() } }).sort({ expiresAt: 1, _id: 1 }).limit(limit).select("_id").lean();
  const expired = await each(due, ({ _id }) => expireCheckout(_id), onError);
  if (!config) return { expired, invalidated: 0 };
  const open = await CheckoutSession.find({ status: "HELD", expiresAt: { $gt: new Date() } }).sort({ expiresAt: 1, _id: 1 }).limit(limit).select("_id").lean();
  return { expired, invalidated: await each(open, ({ _id }) => reconcileCheckout(_id, config, { service: "expiry-sweep" }), onError) };
}

/** Releases overdue ingredient holds that do not belong to a checkout. */
export async function expireReservations({ now = new Date(), limit = 200, onError } = {}) {
  const due = await InventoryReservation.find({ state: "HELD", service: { $ne: checkoutService }, expiresAt: { $lte: now } }).sort({ expiresAt: 1, _id: 1 }).limit(limit).select("_id").lean();
  return each(due, ({ _id }) => ended(expireReservation(_id)), onError);
}

/** Ends holds on batches that were quarantined or recalled. Commitment and consumption are refused in any case. */
export async function invalidateBlockedHolds({ batch, reason = "The batch may no longer be used.", context = { service: "expiry-sweep" }, limit = 200, onError } = {}) {
  const blocked = batch ? [batch] : (await StockBatch.find({ status: { $in: ["QUARANTINED", "RECALLED"] }, reservedMilli: { $gt: 0 } }).select("_id").limit(limit).lean()).map(({ _id }) => _id);
  if (!blocked.length) return 0;
  const holds = await InventoryReservation.find({ state: "HELD", "allocations.batch": { $in: blocked } }).limit(limit).select("service operationId").lean();
  return each(holds, ({ _id, service, operationId }) => service === checkoutService
    ? invalidateCheckout(checkoutOf(operationId), "ITEM_UNAVAILABLE", context) : ended(invalidateReservation(_id, { reason }, context)), onError);
}
