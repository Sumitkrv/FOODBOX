import { Coupon, CouponRedemption, Order } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { evaluateCoupon } from "./coupon-rules.js";
import { fingerprintOf, requireSameRequest } from "./stock-ledger.js";

/* ---------- Uses ---------- */

/** Uses that count now. A hold that ran out does not. */
const countedUses = (now = new Date()) => ({ $or: [{ state: "CONFIRMED" }, { state: "HELD", expiresAt: { $gt: now } }] });
/** Orders from before Phase 7 used a coupon without a redemption record. A cancelled order gives its use back. */
const olderOrders = (code) => ({ "pricing.couponCode": code, status: { $ne: "cancelled" }, couponRedemption: { $exists: false } });

async function countUses({ _id, code }, { user, except }, session) {
  // One after the other: a transaction does not support operations at the same time.
  const redemptions = await CouponRedemption.countDocuments({ coupon: _id, ...(user && { user }), ...(except && { operationId: { $ne: except } }), ...countedUses() }).session(session);
  return redemptions + await Order.countDocuments({ ...olderOrders(code), ...(user && { user }) }).session(session);
}

/** Reads only the numbers that a limit of this coupon needs. */
async function readUsage(coupon, user, session = null, except) {
  return {
    ...(coupon.totalLimit && { total: await countUses(coupon, { except }, session) }),
    ...(coupon.perCustomerLimit && user && { customer: await countUses(coupon, { user, except }, session) }),
    ...(coupon.firstOrderOnly && user && { hasOrdered: Boolean(await Order.exists({ user, status: { $nin: ["cancelled", "pending_payment"] } }).session(session)) }),
  };
}

/** The counters of several coupons for the admin pages. */
export async function usageOf(coupons) {
  const now = new Date();
  const [redeemed, older] = await Promise.all([
    CouponRedemption.aggregate([
      { $match: { coupon: { $in: coupons.map(({ _id }) => _id) }, ...countedUses(now) } },
      { $group: { _id: { coupon: "$coupon", state: "$state" }, count: { $sum: 1 }, amountMinor: { $sum: "$amountMinor" } } },
    ]),
    Order.aggregate([
      { $match: { "pricing.couponCode": { $in: coupons.map(({ code }) => code) }, status: { $ne: "cancelled" }, couponRedemption: { $exists: false } } },
      { $group: { _id: "$pricing.couponCode", count: { $sum: 1 }, amountMinor: { $sum: "$pricing.discountMinor" } } },
    ]),
  ]);
  return new Map(coupons.map(({ _id, code }) => {
    const find = (state) => redeemed.find((row) => String(row._id.coupon) === String(_id) && row._id.state === state) ?? { count: 0, amountMinor: 0 };
    const orders = older.find((row) => row._id === code) ?? { count: 0, amountMinor: 0 };
    return [String(_id), { used: find("CONFIRMED").count + orders.count, held: find("HELD").count, discountMinor: find("CONFIRMED").amountMinor + orders.amountMinor }];
  }));
}

/* ---------- Eligibility ---------- */

/** Checks a coupon against priced lines. It reads only: a coupon in a cart uses nothing up. */
export async function assessCoupon(coupon, lines, { user, session = null, except } = {}) {
  const usage = coupon?.status === "active" ? await readUsage(coupon, user, session, except) : {};
  const result = evaluateCoupon(coupon, lines, { signedIn: Boolean(user), usage });
  return { code: coupon?.code, coupon, ...result };
}

export const findCoupon = (filter, session = null) => Coupon.findOne(filter).session(session).lean();

/* ---------- Redemption: only for a real order or checkout ---------- */

function requireTransaction(session) {
  if (!session?.inTransaction()) throw new Error("A coupon redemption needs a transaction.");
}

/**
 * Sets one use of a coupon aside. Both limits are checked in the transaction that also changes the
 * coupon itself, so two operations can never take the last use together: the database repeats the
 * slower one, which then sees the use of the other. Repeating an operation returns its first result.
 */
export async function holdRedemption({ coupon: couponId, user, operationId, amountMinor, ttlSeconds, expiresAt }, session) {
  requireTransaction(session);
  const fingerprint = fingerprintOf({ coupon: String(couponId), user: String(user), amountMinor });
  const previous = await CouponRedemption.findOne({ operationId }).session(session);
  if (previous) {
    requireSameRequest(previous, fingerprint);
    if (previous.state === "RELEASED") throw new AppError(409, "REDEMPTION_CLOSED", "This use of the coupon has already ended.");
    return previous;
  }
  const now = new Date();
  const coupon = await Coupon.findOneAndUpdate({ _id: couponId, status: "active", startsAt: { $lte: now }, expiresAt: { $gt: now } },
    { $inc: { redemptionRevision: 1 } }, { session, returnDocument: "after" }).lean();
  if (!coupon) throw new AppError(422, "INVALID_COUPON", "That coupon is no longer available.");
  const usage = await readUsage(coupon, user, session);
  if (usage.total >= coupon.totalLimit) throw new AppError(422, "INVALID_COUPON", "This coupon has been used up.");
  if (usage.customer >= coupon.perCustomerLimit) throw new AppError(422, "INVALID_COUPON", "You have already used this coupon.");
  if (usage.hasOrdered) throw new AppError(422, "INVALID_COUPON", "This coupon is only for a first order.");
  const [redemption] = await CouponRedemption.create([{
    coupon: couponId, user, operationId, fingerprint, amountMinor, heldAt: now, expiresAt: expiresAt ?? new Date(+now + ttlSeconds * 1000),
  }], { session });
  return redemption;
}

async function loadRedemption(operationId, session) {
  requireTransaction(session);
  const redemption = await CouponRedemption.findOne({ operationId }).session(session);
  if (!redemption) throw new AppError(404, "REDEMPTION_NOT_FOUND", "This use of a coupon was not found.");
  return redemption;
}

/** Makes a hold final once the order exists. */
export async function confirmRedemption(operationId, { order }, session) {
  const redemption = await loadRedemption(operationId, session);
  if (redemption.state === "CONFIRMED") {
    if (String(redemption.order) !== String(order)) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This operation key was already used for a different request.");
    return redemption;
  }
  if (redemption.state === "RELEASED" || redemption.expiresAt <= new Date()) throw new AppError(409, "REDEMPTION_CLOSED", "This use of the coupon has already ended.");
  redemption.set({ state: "CONFIRMED", order, confirmedAt: new Date() });
  return redemption.save({ session });
}

/** Gives a use back, before or after the order. The record stays. */
export async function releaseRedemption(operationId, { reason }, session) {
  const redemption = await loadRedemption(operationId, session);
  if (redemption.state === "RELEASED") return redemption;
  await Coupon.updateOne({ _id: redemption.coupon }, { $inc: { redemptionRevision: 1 } }, { session });
  redemption.set({ state: "RELEASED", releasedAt: new Date(), reason });
  return redemption.save({ session });
}
