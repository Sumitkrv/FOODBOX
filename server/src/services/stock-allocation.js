import { Types } from "mongoose";
import { Ingredient, StockBatch } from "../models/index.js";
import { safeMilli } from "../utils/units.js";

const time = (value) => value ? +new Date(value) : Infinity;

/**
 * Why a batch cannot be used, or null when it can. `until` is the moment at which the food must still
 * be usable. A missing expiry date blocks a batch unless the ingredient is recorded as non-expiring.
 */
export function blockOf({ status, expiresAt }, { nonExpiring = false, until = new Date() } = {}) {
  if (status !== "AVAILABLE") return status;
  if (expiresAt) return new Date(expiresAt) > until ? null : "EXPIRED";
  return nonExpiring ? null : "EXPIRY_UNKNOWN";
}

/** The same rule as a database filter. `nonExpiring` lists the ingredients with that policy. */
export const usableFilter = (until, nonExpiring) => ({
  status: "AVAILABLE", $or: [{ expiresAt: { $gt: until } }, { expiresAt: null, ingredient: { $in: nonExpiring } }],
});

/** First expired, first out. Batches without a date come last, then the oldest delivery, then the ID. */
export function byExpiry(a, b) {
  const expiry = time(a.expiresAt), other = time(b.expiresAt);
  if (expiry !== other) return expiry < other ? -1 : 1;
  return time(a.receivedAt) - time(b.receivedAt) || (String(a._id) < String(b._id) ? -1 : 1);
}

/**
 * Chooses batches for every requirement. It never returns a part of a selection: when something is
 * short, `allocations` is empty and `shortages` names the ingredients.
 */
export function planAllocations(requirements, batches, { nonExpiring = new Set(), until = new Date() } = {}) {
  const allocations = [], shortages = [];
  for (const { ingredient, unit, quantityMilli } of requirements) {
    let missing = quantityMilli;
    const candidates = batches.filter((batch) => String(batch.ingredient) === String(ingredient) && batch.unit === unit
      && !blockOf(batch, { nonExpiring: nonExpiring.has(String(ingredient)), until })).sort(byExpiry);
    for (const batch of candidates) {
      const taken = Math.min(missing, batch.onHandMilli - batch.reservedMilli);
      if (taken <= 0) continue;
      allocations.push({ batch: batch._id, ingredient, quantityMilli: taken });
      missing -= taken;
      if (!missing) break;
    }
    if (missing) shortages.push({ ingredient, missingMilli: missing });
  }
  return { allocations: shortages.length ? [] : allocations, shortages };
}

/* ---------- Database ---------- */

/** Ingredients that somebody confirmed as non-expiring. */
export async function nonExpiringAmong(ids, session = null) {
  const found = await Ingredient.find({ ...(ids && { _id: { $in: ids } }), expiryPolicy: "non-expiring" }).select("_id").session(session).lean();
  return found.map(({ _id }) => _id);
}

/** Usable batches with free stock for the given ingredients. */
export async function loadUsable(ids, until, session = null) {
  const nonExpiring = await nonExpiringAmong(ids, session);
  const batches = await StockBatch.find({
    ingredient: { $in: ids }, onHandMilli: { $gt: 0 }, ...usableFilter(until, nonExpiring), $expr: { $gt: ["$onHandMilli", "$reservedMilli"] },
  }).select("ingredient unit onHandMilli reservedMilli status expiresAt receivedAt").session(session).lean();
  return { batches, nonExpiring: new Set(nonExpiring.map(String)) };
}

/** How much of each ingredient can still be promised. Ingredients without usable stock are missing from the map. */
export async function readPool(ids, until = new Date(), session = null) {
  const nonExpiring = await nonExpiringAmong(ids, session);
  const rows = await StockBatch.aggregate([
    { $match: { ...(ids && { ingredient: { $in: ids.map((id) => new Types.ObjectId(String(id))) } }), onHandMilli: { $gt: 0 }, ...usableFilter(until, nonExpiring) } },
    { $group: { _id: "$ingredient", free: { $sum: { $subtract: ["$onHandMilli", "$reservedMilli"] } } } },
  ]).session(session);
  return new Map(rows.map(({ _id, free }) => [String(_id), safeMilli(free)]));
}
