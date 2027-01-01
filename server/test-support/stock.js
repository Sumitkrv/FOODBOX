// Puts made-up ingredient stock into a test database, through the same functions as the admin pages.
import { randomUUID } from "node:crypto";
import { Ingredient, Recipe } from "../src/models/index.js";
import { readPool } from "../src/services/stock-allocation.js";
import { receiveStock } from "../src/services/stock-batches.js";
import { kitNeeds, kitsPossible } from "../src/services/stock-requirements.js";
import { addDays, dayOf } from "../src/utils/india-time.js";
import { fromMilli } from "../src/utils/units.js";

export const inDays = (days) => dayOf(addDays(new Date(), days));

/** Receives one batch and returns its ID. */
export async function receive(ingredient, quantity, { actor, days = 60, ...fields } = {}) {
  const { baseUnit } = await Ingredient.findById(ingredient).select("baseUnit").lean();
  const { id } = await receiveStock({ key: randomUUID(), ingredientId: String(ingredient), quantity, unit: baseUnit, ...(days !== null && { expiresOn: inDays(days) }), ...fields }, { actor });
  return id;
}

export async function needsOf(kit, servings = kit.configurations[0].servings) {
  const recipe = await Recipe.findById(kit.recipe).lean();
  const ingredients = new Map((await Ingredient.find({ _id: { $in: recipe.ingredients.map(({ ingredient }) => ingredient) } }).lean()).map((record) => [String(record._id), record]));
  return kitNeeds({ recipe, servings, ingredients }).needs;
}

/** Receives exactly what a number of kits of the first serving size needs. */
export async function stockKit(kit, count, actor) {
  for (const [id, { milli }] of await needsOf(kit)) await receive(id, fromMilli(milli * count), { actor });
}

/** How many kits of the first serving size the stock allows now. */
export async function kitsLeft(kit) {
  const needs = await needsOf(kit);
  return kitsPossible(await readPool([...needs.keys()]), needs);
}

/** Enough of every active ingredient for tests that are not about stock. */
export async function stockEverything(actor, quantity = 50_000) {
  for (const { _id } of await Ingredient.find({ active: true }).select("_id").lean()) await receive(_id, quantity, { actor });
}
