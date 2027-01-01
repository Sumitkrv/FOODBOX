import { Ingredient, MealKit, Recipe } from "../models/index.js";
import { readPool } from "./stock-allocation.js";
import { kitNeeds, kitsPossible } from "./stock-requirements.js";

const maxAge = 5000;
const maxTimeMS = 3000;
let saved, loading;

/** AVAILABLE when one kit without extras can be made, UNKNOWN when the records do not say what it needs. */
export function variantState(recipe, servings, ingredients, pool) {
  const { needs, gaps } = kitNeeds({ recipe, servings, ingredients });
  if (gaps.length) return "UNKNOWN";
  return kitsPossible(pool, needs) > 0 ? "AVAILABLE" : "UNAVAILABLE";
}

async function load() {
  const now = new Date();
  const [kits, recipes, ingredients, pool] = await Promise.all([
    MealKit.find({ status: "published", recipe: { $type: "objectId" } }).select("recipe configurations.sku configurations.servings configurations.enabled").maxTimeMS(maxTimeMS).lean(),
    Recipe.find().select("servings ingredients.ingredient ingredients.amount ingredients.unit ingredients.scaling").maxTimeMS(maxTimeMS).lean(),
    Ingredient.find().select("baseUnit").maxTimeMS(maxTimeMS).lean(),
    readPool(null, now),
  ]);
  const byId = (records) => new Map(records.map((record) => [String(record._id), record]));
  const recipeById = byId(recipes), ingredientById = byId(ingredients);
  const states = new Map(), known = new Map();
  for (const { recipe, configurations } of kits) {
    for (const { sku, servings, enabled } of configurations) {
      if (!enabled) continue;
      // Several products can share a recipe, and their answer is then the same.
      const key = `${recipe}:${servings}`;
      if (!known.has(key)) known.set(key, variantState(recipeById.get(String(recipe)), servings, ingredientById, pool));
      states.set(sku, known.get(key));
    }
  }
  return makeView(states);
}

const makeView = (states) => ({
  stateOf: (sku) => states.get(sku) ?? "UNKNOWN",
  available: [...states].filter(([, state]) => state === "AVAILABLE").map(([sku]) => sku),
});

/**
 * Whether each published serving size can be ordered, for pages that list many products. It is worked
 * out from the stock batches in four queries, however many products a page shows, and kept for five
 * seconds. A change in this process forgets it at once. Nothing is stored in the products.
 */
export async function stockView() {
  if (saved && saved.until > Date.now()) return saved.view;
  const started = loading ??= load();
  try {
    const view = await started;
    if (loading === started) saved = { view, until: Date.now() + maxAge };
    return view;
  } catch (error) {
    // The menu still opens when stock cannot be read, and says that it is not confirmed.
    if (!/^Mongo/.test(error.name)) throw error;
    return makeView(new Map());
  } finally {
    if (loading === started) loading = undefined;
  }
}

export function forgetStockView() {
  saved = undefined;
  loading = undefined;
}
