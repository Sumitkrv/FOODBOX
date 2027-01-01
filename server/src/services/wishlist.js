import { MealKit, Wishlist } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { maxWishes } from "../utils/cart-fields.js";
import { pageMeta } from "./admin-records.js";
import { variantStates } from "./availability.js";
import { appendSelection, cartTransaction, cartView } from "./cart.js";
import { loadReferences } from "./catalog-facts.js";
import { priceSelection } from "./pricing.js";

const published = { status: "published" };

/** The choice that was saved with the product, as long as it is still offered exactly like that. */
function savedChoice(kit, addOns, { selection }) {
  if (!selection) return null;
  const { variant, addOns: extras, problems } = priceSelection(kit, addOns, { sku: selection.sku, extras: selection.addOns });
  if (problems.length) return { available: false };
  return { available: true, variantId: variant.sku, label: variant.label, addOns: extras.map(({ code, name, quantity }) => ({ addOnId: code, name, quantity })) };
}

/**
 * The saved meal kits of one customer. A product that left the menu stays in the list, so that nothing
 * disappears without a word, but only with the name it had when it was saved.
 */
export async function getWishlist(user, { page, limit }) {
  const [entries, total] = await Promise.all([
    Wishlist.find({ user }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Wishlist.countDocuments({ user }),
  ]);
  const kits = await MealKit.find({ _id: { $in: entries.map(({ mealKit }) => mealKit) }, ...published })
    .select("slug name photos configurations recipe addOns catalogPriceMinor").lean();
  const references = await loadReferences(kits, null, { withAddOns: true });
  const stock = await variantStates(kits, references);
  const byId = new Map(kits.map((kit) => [String(kit._id), kit]));
  const data = entries.map((entry) => {
    const kit = byId.get(String(entry.mealKit)), base = { id: String(entry.mealKit), savedAt: entry.createdAt };
    if (!kit) return { ...base, name: entry.name ?? "A meal kit that left the menu", onMenu: false, available: false, variants: [], selection: null };
    const variants = kit.configurations.filter(({ enabled }) => enabled).map((option) => {
      const availability = stock.stateOf(option.sku);
      return { id: option.sku, label: option.label, servings: option.servings, priceMinor: option.priceMinor, available: availability === "AVAILABLE", availability };
    });
    return {
      ...base, name: kit.name, slug: kit.slug, ...(kit.photos?.[0]?.url && { image: kit.photos[0].url }), priceMinor: kit.catalogPriceMinor,
      onMenu: true, available: variants.some(({ available }) => available), variants, selection: savedChoice(kit, [...references.addOns.values()], entry),
    };
  });
  return { data, meta: pageMeta(page, limit, total) };
}

/** Only the product IDs, for the hearts on the menu. */
export async function wishedProducts(user) {
  const entries = await Wishlist.find({ user }).sort({ createdAt: -1 }).limit(maxWishes).select("mealKit").lean();
  return { productIds: entries.map(({ mealKit }) => String(mealKit)) };
}

export async function saveWish(user, mealKit) {
  const filter = { user, mealKit };
  if (await Wishlist.exists(filter)) return;
  const kit = await MealKit.findOne({ _id: mealKit, ...published }).select("name").lean();
  if (!kit) throw new AppError(404, "KIT_NOT_FOUND", "This meal kit is unavailable.");
  if (await Wishlist.countDocuments({ user }) >= maxWishes) throw new AppError(422, "WISHLIST_LIMIT", `You can save up to ${maxWishes} meal kits.`);
  try {
    await Wishlist.updateOne(filter, { $setOnInsert: { ...filter, name: kit.name } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

export const removeWish = (user, mealKit) => Wishlist.deleteOne({ user, mealKit });

export function moveWish(user, mealKitId, input) {
  return cartTransaction(async (session) => {
    const removed = await Wishlist.deleteOne({ mealKit: mealKitId, user }, { session });
    if (!removed.deletedCount) throw new AppError(404, "WISH_NOT_FOUND", "This kit is not saved to your wishlist.");
    const cart = await appendSelection(user, { ...input, productId: mealKitId }, session);
    return cartView(cart, user, session);
  });
}
