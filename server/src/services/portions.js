import { nutrients } from "../utils/catalog-fields.js";
import { fromMilli, recipeMilli, scaleMilli, wholeMilli } from "../utils/units.js";

const round = (value, places) => Math.round((value + Number.EPSILON) * 10 ** places) / 10 ** places;

/**
 * One recipe line for a number of servings, in thousandths of the unit: amount × servings ÷ recipe
 * servings, to the nearest thousandth. Pieces and packs cannot be divided in a box, so they round up.
 * The box shown to customers and the stock that is reserved for it both come from here.
 */
export function portionMilli({ amount, unit, scaling }, servings, recipeServings) {
  const base = recipeMilli(amount, unit);
  const exact = scaling === "fixed" ? base : scaleMilli(base, servings, recipeServings);
  return { milli: wholeMilli(exact, unit), exact };
}

/** The same as an amount for people. `exactAmount` says what the recipe itself needs when pieces were rounded up. */
export function scaleAmount(line, servings, recipeServings) {
  const { milli, exact } = portionMilli(line, servings, recipeServings);
  return { amount: fromMilli(milli), ...(milli !== exact && { exactAmount: fromMilli(exact) }) };
}

/** Ingredient lines for one kit. `names` maps an ingredient ID to its name. */
export function scaleIngredients(recipe, servings, names) {
  return recipe.ingredients.map((line) => ({
    name: names.get(String(line.ingredient)) ?? "Ingredient",
    ...scaleAmount(line, servings, recipe.servings),
    unit: line.unit,
    ...(line.note && { note: line.note }),
    ...(line.scaling === "fixed" && { fixed: true }),
  }));
}

function known(facts) {
  return Object.fromEntries(nutrients.filter((name) => Number.isFinite(facts?.[name])).map((name) => [name, facts[name]]));
}

function multiply(facts, factor) {
  return Object.fromEntries(Object.entries(facts).map(([name, value]) => [name, round(value * factor, 1)]));
}

/** Known values only. Returns null when nothing is known, so that unknown never looks like zero. */
export function nutritionPerServing(recipe) {
  const facts = known(recipe?.nutrition);
  return Object.keys(facts).length ? facts : null;
}

export function nutritionPerKit(recipe, servings) {
  const facts = nutritionPerServing(recipe);
  return facts && multiply(facts, servings);
}

/**
 * Totals for one kit with its extras. A nutrient is included only when the recipe and every chosen
 * extra have a value for it. The others are named in `incomplete`.
 */
export function nutritionWithExtras(recipe, servings, extras) {
  const base = nutritionPerKit(recipe, servings);
  if (!base) return { total: null, incomplete: [] };
  const total = {}, incomplete = [];
  for (const [name, value] of Object.entries(base)) {
    if (extras.every(({ nutrition }) => Number.isFinite(nutrition?.[name]))) {
      total[name] = round(value + extras.reduce((sum, { nutrition, quantity }) => sum + nutrition[name] * quantity, 0), 1);
    } else {
      incomplete.push(name);
    }
  }
  return { total: Object.keys(total).length ? total : null, incomplete };
}
