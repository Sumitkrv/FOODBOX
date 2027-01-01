import { MealKit } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { safeMilli } from "../utils/units.js";
import { loadReferences } from "./catalog-facts.js";
import { portionMilli } from "./portions.js";
import { priceSelection } from "./pricing.js";

/**
 * The ingredients of one kit with its extras. `needs` maps an ingredient ID to its unit and quantity.
 * `gaps` lists what the records do not say. With a gap the need is unknown, and nobody may guess it.
 */
export function kitNeeds({ recipe, servings, addOns = [], ingredients }) {
  const needs = new Map(), gaps = [];
  function add(line, milli, part) {
    const id = String(line.ingredient);
    const ingredient = ingredients.get(id);
    if (!ingredient || ingredient.baseUnit !== line.unit) return gaps.push({ part, ingredient: id });
    needs.set(id, { unit: line.unit, milli: safeMilli((needs.get(id)?.milli ?? 0) + milli) });
  }
  if (!recipe?.ingredients?.length) gaps.push({ part: "RECIPE" });
  for (const line of recipe?.ingredients ?? []) add(line, portionMilli(line, servings, recipe.servings).milli, "RECIPE");
  for (const { addOn, quantity } of addOns) {
    if (!addOn.ingredients?.length) gaps.push({ part: "ADD_ON", addOn: addOn.slug });
    // Each unit of an extra is packed on its own, so its pieces round up before they are multiplied.
    for (const line of addOn.ingredients ?? []) {
      add(line, safeMilli(portionMilli({ ...line, scaling: "fixed" }, 1, 1).milli * quantity), "ADD_ON");
    }
  }
  return { needs, gaps };
}

/** Adds up several selections. The same ingredient in two of them is counted once, with both quantities. */
export function sumNeeds(selections) {
  const total = new Map();
  for (const { needs, quantity } of selections) {
    for (const [id, { unit, milli }] of needs) total.set(id, { unit, milli: safeMilli((total.get(id)?.milli ?? 0) + safeMilli(milli * quantity)) });
  }
  return total;
}

/** How many such kits the pool allows. */
export const kitsPossible = (pool, needs) => Math.min(...[...needs].map(([id, { milli }]) => Math.floor(Math.max(0, pool.get(id) ?? 0) / milli)));

/** Takes kits out of a pool that exists only in memory. */
export function takeKits(pool, needs, quantity) {
  for (const [id, { milli }] of needs) pool.set(id, (pool.get(id) ?? 0) - milli * quantity);
}

/**
 * Loads the chosen products and works out what they need. The caller sends only the choice itself:
 * products, serving sizes, extras, and counts. Every quantity of food comes from stored records.
 */
export async function calculateIngredientRequirements(selections, session = null) {
  const kits = new Map((await MealKit.find({ _id: { $in: selections.map(({ mealKit }) => mealKit) }, status: "published" }).session(session).lean())
    .map((kit) => [String(kit._id), kit]));
  const references = await loadReferences([...kits.values()], session, { withAddOns: true });
  const measured = selections.map(({ mealKit, sku, quantity, addOns = [] }) => {
    const kit = kits.get(String(mealKit));
    const recipe = kit?.recipe && references.recipes.get(String(kit.recipe));
    const priced = priceSelection(kit, [...references.addOns.values()], { sku, quantity, extras: addOns });
    if (!recipe || priced.problems.length) {
      throw new AppError(409, "STOCK_UNAVAILABLE", `${kit?.name ?? "A meal kit"} — ${priced.problems[0]?.message ?? "This meal kit is no longer offered."}`);
    }
    const { needs, gaps } = kitNeeds({ recipe, servings: priced.variant.servings, addOns: priced.addOns, ingredients: references.ingredients });
    if (gaps.length) throw new AppError(409, "STOCK_UNKNOWN", `${kit.name} — The stock of this selection cannot be confirmed.`);
    return {
      needs, quantity,
      line: {
        mealKit: kit._id, slug: kit.slug, sku, servings: priced.variant.servings, quantity,
        addOns: priced.addOns.map(({ code, quantity: count }) => ({ code, quantity: count })),
        recipe: recipe._id, recipeRevision: recipe.revision, productRevision: kit.revision ?? 1,
      },
    };
  });
  const requirements = [...sumNeeds(measured)].sort(([a], [b]) => a < b ? -1 : 1)
    .map(([ingredient, { unit, milli }]) => ({ ingredient, unit, quantityMilli: milli }));
  return { lines: measured.map(({ line }) => line), requirements };
}

