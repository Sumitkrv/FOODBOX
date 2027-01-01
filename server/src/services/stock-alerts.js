import { Ingredient, InventoryAlert, StockBatch } from "../models/index.js";
import { addDays } from "../utils/india-time.js";
import { AppError } from "../utils/app-error.js";
import { readPool } from "./stock-allocation.js";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { recordAudit } from "./audit.js";

/** What the numbers say about an ingredient. Without a threshold, only "nothing left" is reported. */
export function stockLevel(availableMilli, { lowStockMilli, reorderMilli }) {
  if (availableMilli <= 0) return "OUT";
  if (Number.isInteger(lowStockMilli) && availableMilli <= lowStockMilli) return "LOW";
  return Number.isInteger(reorderMilli) && availableMilli <= reorderMilli ? "REORDER" : "OK";
}

/** Batches with food left whose date has passed, or will pass within the ingredient's own warning time. */
export async function expiringBatches(ingredients, now = new Date()) {
  const longest = Math.max(0, ...ingredients.map(({ expiryWarningDays }) => expiryWarningDays ?? 0));
  const byId = new Map(ingredients.map((ingredient) => [String(ingredient._id), ingredient]));
  const batches = await StockBatch.find({
    ingredient: { $in: [...byId.keys()] }, status: { $in: ["AVAILABLE", "QUARANTINED"] }, onHandMilli: { $gt: 0 }, expiresAt: { $lte: addDays(now, longest) },
  }).select("ingredient status expiresAt onHandMilli").lean();
  return batches.flatMap((batch) => {
    if (batch.expiresAt <= now) return [{ batch, type: "EXPIRED" }];
    const { expiryWarningDays } = byId.get(String(batch.ingredient));
    return batch.status === "AVAILABLE" && expiryWarningDays && batch.expiresAt <= addDays(now, expiryWarningDays) ? [{ batch, type: "NEAR_EXPIRY" }] : [];
  });
}

/**
 * Compares the open alerts with the real stock: opens what is new, updates the numbers, and closes
 * what no longer applies. Safe to run at the same time in several places.
 */
export async function refreshAlerts(ids = null, now = new Date()) {
  const ingredients = await Ingredient.find({ ...(ids && { _id: { $in: ids } }), active: true }).select("lowStockMilli reorderMilli expiryWarningDays").lean();
  const pool = await readPool(ids, now);
  const wanted = new Map();
  for (const { _id, lowStockMilli } of ingredients) {
    const free = pool.get(String(_id)) ?? 0;
    if (!Number.isInteger(lowStockMilli) || free > lowStockMilli) continue;
    wanted.set(`LOW_STOCK:${_id}`, { type: "LOW_STOCK", ingredient: _id, quantityMilli: free, thresholdMilli: lowStockMilli });
  }
  for (const { batch, type } of await expiringBatches(ingredients, now)) {
    wanted.set(`${type}:${batch._id}`, { type, ingredient: batch.ingredient, batch: batch._id, quantityMilli: batch.onHandMilli, expiresAt: batch.expiresAt });
  }

  const open = await InventoryAlert.find({ open: true, ...(ids && { ingredient: { $in: ids } }) }).select("key").lean();
  const known = new Set(open.map(({ key }) => key));
  const ended = open.filter(({ key }) => !wanted.has(key)).map(({ _id }) => _id);
  if (ended.length) await InventoryAlert.updateMany({ _id: { $in: ended }, open: true }, { $set: { open: false, state: "RESOLVED", resolvedAt: now, checkedAt: now } });
  const { insertedCount } = await writeAlerts([...wanted], known, now);
  return { opened: insertedCount, resolved: ended.length };
}

async function writeAlerts(wanted, known, now) {
  if (!wanted.length) return { insertedCount: 0 };
  try {
    return await InventoryAlert.bulkWrite(wanted.map(([key, { type, ingredient, batch, ...facts }]) => known.has(key)
      ? { updateOne: { filter: { key, open: true }, update: { $set: { ...facts, checkedAt: now } } } }
      : { insertOne: { document: { key, type, ingredient, batch, ...facts, checkedAt: now } } }), { ordered: false });
  } catch (error) {
    // Another server opened the same alert first. The unique index keeps it single.
    if (error.code !== 11000) throw error;
    return { insertedCount: error.insertedCount ?? error.result?.insertedCount ?? 0 };
  }
}

export function acknowledgeAlert(id, context) {
  return commerceTransaction(async (session) => {
    const alert = await InventoryAlert.findById(id).session(session);
    if (!alert) throw new AppError(404, "NOT_FOUND", "This alert was not found.");
    if (alert.state !== "ACTIVE") return;
    alert.set({ state: "ACKNOWLEDGED", acknowledgedAt: new Date(), acknowledgedBy: context.actor });
    await alert.save({ session });
    await recordAudit(session, context, { resourceType: "ALERT", action: "ACKNOWLEDGED", resource: alert._id, label: alert.key });
  });
}
