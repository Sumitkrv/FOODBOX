import { MealKit } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { maxKitQuantity } from "../utils/catalog-fields.js";
import { loadReferences } from "./catalog-facts.js";
import { readPool } from "./stock-allocation.js";
import { kitNeeds, kitsPossible } from "./stock-requirements.js";
import { variantState } from "./stock-view.js";

const messages = {
  VARIANT: "This serving size cannot be prepared right now. Choose another one.",
  ADD_ONS: "The chosen extras cannot be added right now. Remove or change them.",
  QUANTITY: "This many kits cannot be prepared right now. Choose fewer.",
  NOT_CONFIRMED: "We cannot confirm the stock of this selection right now.",
};
const ingredientIds = (records) => [...new Set(records.flatMap(({ ingredients = [] }) => ingredients.map(({ ingredient }) => String(ingredient))))];

/**
 * Whether a priced selection can be made from the stock at this moment. It reads and never reserves.
 * `limit` is how many such kits are possible, up to the largest order. `reason` says what to change,
 * and `variant` is the state of the serving size on its own, without extras.
 */
export async function assessSelection({ recipe, servings, addOns, quantity, ingredients }) {
  const chosen = kitNeeds({ recipe, servings, addOns, ingredients }), plain = kitNeeds({ recipe, servings, ingredients });
  const answer = (state, reason, { limit = 0, variant = state } = {}) => ({ state, checkedAt: new Date(), ...(reason && { reason, message: messages[reason] }), limit, variant });
  let pool;
  try {
    pool = await readPool([...chosen.needs.keys()]);
  } catch (error) {
    if (!/^Mongo/.test(error.name)) throw error;
    return answer("UNKNOWN", "NOT_CONFIRMED");
  }
  const variant = plain.gaps.length ? "UNKNOWN" : kitsPossible(pool, plain.needs) ? "AVAILABLE" : "UNAVAILABLE";
  if (variant !== "AVAILABLE") return answer(variant, variant === "UNKNOWN" ? "NOT_CONFIRMED" : "VARIANT");
  if (chosen.gaps.length) return answer("UNKNOWN", "NOT_CONFIRMED", { variant });
  const limit = Math.min(maxKitQuantity, kitsPossible(pool, chosen.needs));
  if (limit >= quantity) return answer("AVAILABLE", null, { limit });
  return answer("UNAVAILABLE", limit ? "QUANTITY" : "ADD_ONS", { limit, variant });
}

/** The state of every serving size of a few products, read directly from the batches. */
export async function variantStates(kits, references) {
  references ??= await loadReferences(kits);
  const recipes = kits.map(({ recipe }) => recipe && references.recipes.get(String(recipe))).filter(Boolean);
  let pool;
  try {
    pool = await readPool(ingredientIds(recipes));
  } catch (error) {
    if (!/^Mongo/.test(error.name)) throw error;
  }
  const states = new Map(kits.flatMap((kit) => (kit.configurations ?? []).map(({ sku, servings }) => {
    const recipe = kit.recipe && references.recipes.get(String(kit.recipe));
    return [sku, pool && recipe ? variantState(recipe, servings, references.ingredients, pool) : "UNKNOWN"];
  })));
  return { stateOf: (sku) => states.get(sku) ?? "UNKNOWN" };
}

export async function requirePublished(slug) {
  const kit = await MealKit.findOne({ slug, status: "published", recipe: { $type: "objectId" } }).lean();
  if (!kit) throw new AppError(404, "PRODUCT_NOT_FOUND", "This meal kit was not found.");
  return kit;
}
