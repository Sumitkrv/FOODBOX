import { maxBoxMeals } from "../utils/subscription-fields.js";
import { basisPoints } from "./coupon-rules.js";
import { multiplyMinor, sumMinor } from "./pricing.js";

/*
 * The rules of a box, without a database: what a plan allows and what a box costs. All amounts are whole paise.
 */

/** What a plan version or draft must say before customers can buy from it. */
export function planContentProblems(plan) {
  const problems = [], add = (field, message) => problems.push([field, message]);
  if (plan.minMeals > plan.maxMeals) add("minMeals", "The smallest box cannot hold more meals than the largest.");
  if (!plan.servings?.length) add("servings", "Choose at least one serving size.");
  const { strategy, fixed = [], perMeal = [], baseMinor, perServingMinor } = plan.pricing ?? {};
  const counts = Array.from({ length: Math.max(0, plan.maxMeals - plan.minMeals + 1) }, (_, index) => plan.minMeals + index);
  if (strategy === "FIXED") {
    const missing = plan.servings.flatMap((servings) => counts.filter((meals) => !fixed.some((row) => row.meals === meals && row.servings === servings)).map((meals) => `${meals} meals for ${servings}`));
    if (missing.length) add("pricing", `Set a price for ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? " and more" : ""}.`);
  }
  if (strategy === "PER_MEAL" && plan.servings.some((servings) => !perMeal.some((row) => row.servings === servings))) add("pricing", "Set the price of one meal for every serving size.");
  if (strategy === "PER_SERVING" && !(Number.isInteger(perServingMinor) && perServingMinor > 0 && Number.isInteger(baseMinor ?? 0))) add("pricing", "Set the price of one serving.");
  if (plan.subscriptionEligible && !plan.frequencies?.length) add("frequencies", "Choose how often a subscription can deliver.");
  if (plan.autoRenewEligible && !plan.subscriptionEligible) add("autoRenewEligible", "Automatic payment needs a plan that can be subscribed to.");
  return problems;
}

/** The price of the box itself, before surcharges, extras, and any saving. Null when the plan has no price for it. */
export function boxPrice(plan, meals, servings) {
  const { strategy, fixed = [], perMeal = [], baseMinor = 0, perServingMinor } = plan.pricing;
  if (!plan.servings.includes(servings) || !Number.isInteger(meals) || meals < plan.minMeals || meals > plan.maxMeals || meals > maxBoxMeals) return null;
  if (strategy === "FIXED") return fixed.find((row) => row.meals === meals && row.servings === servings)?.priceMinor ?? null;
  if (strategy === "PER_MEAL") {
    const row = perMeal.find((entry) => entry.servings === servings);
    return row ? multiplyMinor(row.priceMinor, meals) : null;
  }
  return Number.isInteger(perServingMinor) ? sumMinor([baseMinor ?? 0, multiplyMinor(perServingMinor, meals * servings)]) : null;
}

/**
 * Splits the box price over its meals, so that every order line has a whole price. Each single meal gets
 * an equal share, and the paise that are left go one each to the first meals. `meals` holds
 * `{ quantity, premiumMinor }` and whatever else the caller needs back. A line whose meals got different
 * shares comes back as two, so that a unit price is always exact.
 */
export function allocateBox(meals, priceMinor) {
  const units = meals.reduce((sum, { quantity }) => sum + quantity, 0);
  const share = Math.floor(priceMinor / units);
  let extra = priceMinor - share * units;
  return meals.flatMap((meal) => {
    const bigger = Math.min(extra, meal.quantity);
    extra -= bigger;
    return [[bigger, share + 1], [meal.quantity - bigger, share]].filter(([quantity]) => quantity)
      .map(([quantity, amount]) => ({ ...meal, quantity, boxUnitMinor: amount + (meal.premiumMinor ?? 0) }));
  });
}

/**
 * The amounts of one box. `meals` also holds `addOnsMinor`, the extras of one kit of that meal.
 * `subscription` takes the plan's saving off the box price. Surcharges and extras are never reduced.
 */
export function priceBox(plan, meals, servings, { subscription = false } = {}) {
  const count = meals.reduce((sum, { quantity }) => sum + quantity, 0);
  const baseMinor = boxPrice(plan, count, servings);
  if (baseMinor === null) return null;
  const savingMinor = subscription ? basisPoints(baseMinor, plan.subscriptionDiscountBps ?? 0) : 0;
  const lines = allocateBox(meals, baseMinor - savingMinor);
  const surchargeMinor = sumMinor(meals.map((meal) => multiplyMinor(meal.premiumMinor ?? 0, meal.quantity)));
  const addOnsMinor = sumMinor(meals.map((meal) => multiplyMinor(meal.addOnsMinor ?? 0, meal.quantity)));
  return { baseMinor, savingMinor, surchargeMinor, addOnsMinor, totalMinor: sumMinor([baseMinor - savingMinor, surchargeMinor, addOnsMinor]), lines };
}
