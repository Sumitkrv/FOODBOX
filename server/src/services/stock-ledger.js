import { StockBatch, StockMovement } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { tokenDigest } from "../utils/auth-crypto.js";
import { maxMilli } from "../utils/units.js";

/** A short proof of what an operation was asked to do. Dates and numbers keep one written form. */
export const fingerprintOf = (input) => tokenDigest(JSON.stringify(input));

/** The same operation ID may be sent again, but only for the same request. */
export function requireSameRequest(previous, fingerprint) {
  if (previous.fingerprint !== fingerprint) {
    throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This operation key was already used for a different request.");
  }
}

/**
 * The only function that changes a stock balance. The database checks the limits in the same step
 * that changes the numbers, so an outdated reading can never push a balance below zero or reserve
 * more than there is. Returns null when the batch no longer allows the change.
 */
export async function moveStock(session, { batch, type, onHandDelta = 0, reservedDelta = 0, guard = {}, set = {}, ...details }, { actor, service, requestId } = {}) {
  if (!session?.inTransaction()) throw new Error("A stock change needs a transaction.");
  const onHand = { $add: ["$onHandMilli", onHandDelta] }, reserved = { $add: ["$reservedMilli", reservedDelta] };
  const after = await StockBatch.findOneAndUpdate({
    _id: batch, ...guard, $expr: { $and: [{ $gte: [reserved, 0] }, { $gte: [onHand, reserved] }, { $lte: [onHand, maxMilli] }] },
  }, {
    $inc: { onHandMilli: onHandDelta, reservedMilli: reservedDelta, __v: 1 }, $set: { ...set, ...(actor && { updatedBy: actor }) },
  }, { session, returnDocument: "after" }).lean();
  if (!after) return null;
  const [movement] = await StockMovement.create([{
    ...details, type, batch: after._id, ingredient: after.ingredient, unit: after.unit, onHandDeltaMilli: onHandDelta, reservedDeltaMilli: reservedDelta,
    onHandBeforeMilli: after.onHandMilli - onHandDelta, onHandAfterMilli: after.onHandMilli,
    reservedBeforeMilli: after.reservedMilli - reservedDelta, reservedAfterMilli: after.reservedMilli, actor, service, requestId,
  }], { session });
  return { batch: after, movement };
}
