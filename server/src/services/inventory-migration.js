import mongoose from "mongoose";
import { Ingredient, MealKit, Order } from "../models/index.js";
import { openStatuses } from "../models/order-status.js";

const backupCollection = "legacystockcounts";
const oldFields = { $or: [{ "configurations.stockQuantity": { $exists: true } }, { available: { $exists: true } }] };

/**
 * Removes the finished-kit counts that products had before ingredient stock. They cannot be turned
 * into ingredients: a count of kits does not say which batch or expiry date is on the shelf. The old
 * numbers are copied to `legacystockcounts` first, so that staff can compare them. Safe to repeat.
 */
export async function migrateInventory({ apply = false } = {}) {
  const { db } = mongoose.connection;
  const report = { products: [], openOrders: 0, ingredientsWithoutThreshold: 0 };
  for await (const kit of MealKit.collection.find(oldFields).sort({ slug: 1 })) {
    const counts = (kit.configurations ?? []).filter(({ stockQuantity }) => stockQuantity !== undefined).map(({ sku, stockQuantity }) => ({ sku, stockQuantity }));
    report.products.push({ slug: kit.slug, counts });
    if (!apply) continue;
    await db.collection(backupCollection).updateOne({ _id: String(kit._id) }, { $setOnInsert: { slug: kit.slug, counts, savedAt: new Date() } }, { upsert: true });
    await MealKit.collection.updateOne({ _id: kit._id }, { $unset: { "configurations.$[].stockQuantity": "", available: "" } });
  }
  // These orders hold no ingredient stock. What is packed for them must be recorded as an adjustment.
  report.openOrders = await Order.countDocuments({ status: { $in: openStatuses }, reservation: { $exists: false } });
  report.ingredientsWithoutThreshold = await Ingredient.countDocuments({ active: true, lowStockMilli: { $exists: false } });
  return report;
}
