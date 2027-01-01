import { Ingredient, StockBatch, Supplier, User } from "../models/index.js";
import { addDays, dayOf } from "../utils/india-time.js";
import { fromMilli, isCounted } from "../utils/units.js";
import { saveRecord } from "./admin-records.js";
import { receiveStock } from "./stock-batches.js";

const label = "SAMPLE DATA - not real";
const supplierSlug = "sample-supplier-not-real";
const keyOf = (slug) => `sample-stock-${slug}`.slice(0, 100);

/**
 * Made-up stock for local work: one batch for each active ingredient, received through the same
 * function as real stock. A repeated run skips every ingredient that already has its sample batch.
 */
export async function seedInventory({ days = 30, dryRun = false } = {}) {
  const ingredients = await Ingredient.find({ active: true }).select("slug name baseUnit").sort({ slug: 1 }).lean();
  const existing = new Set((await StockBatch.find({ operationId: { $in: ingredients.map(({ slug }) => `admin:${keyOf(slug)}`) } }).select("operationId").lean()).map(({ operationId }) => operationId));
  const missing = ingredients.filter(({ slug }) => !existing.has(`admin:${keyOf(slug)}`));
  if (dryRun || !missing.length) return { created: missing.length, existing: ingredients.length - missing.length };

  const admin = await User.findOne({ role: "ADMIN", status: "ACTIVE" }).select("_id").sort({ _id: 1 }).lean();
  if (!admin) throw new Error("Create an administrator first with `npm run admin:bootstrap`. Every stock movement names a person.");
  const context = { actor: admin._id };
  const supplier = await Supplier.findOne({ slug: supplierSlug }).select("_id").lean();
  const supplierId = supplier ? String(supplier._id) : (await saveRecord("suppliers", null, { slug: supplierSlug, name: `Sample supplier (${label})`, notes: "Made up for development. Do not contact." }, context)).id;
  const now = new Date();
  for (const { _id, slug, baseUnit } of missing) {
    await receiveStock({
      key: keyOf(slug), ingredientId: String(_id), supplierId, lotNumber: "SAMPLE", quantity: isCounted(baseUnit) ? 200 : fromMilli(20_000_000), unit: baseUnit,
      expiresOn: dayOf(addDays(now, days)), note: `${label}. The quantity and the expiry date are made up.`,
    }, context);
  }
  return { created: missing.length, existing: ingredients.length - missing.length };
}
