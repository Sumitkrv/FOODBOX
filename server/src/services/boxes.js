import { Types } from "mongoose";
import { lineAddOns } from "../models/cart.js";
import { MealKit } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { currentPlan, planVersion } from "./box-plans.js";
import { priceBox } from "./box-pricing.js";
import { measureLines } from "./cart-lines.js";
import { checkoutAmounts, deliveryCharge } from "./delivery-rules.js";
import { zoneFor } from "./delivery.js";
import { currentVersion, menuVersion, selectionOpen } from "./menus.js";
import { multiplyMinor, sumMinor } from "./pricing.js";
import { fingerprintOf } from "./stock-ledger.js";

/*
 * A meal box: meals chosen from a weekly menu under the rules of a plan. The same composition is used by
 * the box builder, the cart, the checkout, and subscriptions, so that no path can skip a rule. The
 * browser names meals and counts. Serving sizes, prices, and ingredients come from stored records.
 */

const problem = (code, message, productId) => ({ code, message, ...(productId && { productId: String(productId) }) });

/** The rules of the plan and the menu for a choice. `kits` maps product IDs to their records. */
export function boxRuleProblems({ plan, menu, servings, meals, kits }) {
  const problems = [];
  const total = meals.reduce((sum, { quantity }) => sum + quantity, 0);
  if (total < plan.minMeals) problems.push(problem("TOO_FEW_MEALS", `Choose ${plan.minMeals - total} more ${plan.minMeals - total === 1 ? "meal" : "meals"}. This box holds at least ${plan.minMeals}.`));
  if (total > plan.maxMeals) problems.push(problem("TOO_MANY_MEALS", `This box holds at most ${plan.maxMeals} meals.`));
  if (!plan.servings.includes(servings)) problems.push(problem("SERVINGS_NOT_ALLOWED", "This box is not offered in this serving size."));
  if (menu.plans.length && !menu.plans.some((id) => String(id) === String(plan.plan))) problems.push(problem("PLAN_NOT_ON_MENU", "This box cannot be filled from this week's menu."));
  const counted = new Map();
  for (const { mealKit, quantity, addOns = [] } of meals) {
    const id = String(mealKit), kit = kits.get(id), entry = menu.entries.find((item) => String(item.mealKit) === id);
    counted.set(id, (counted.get(id) ?? 0) + quantity);
    const name = kit?.name ?? "A meal";
    if (!entry) problems.push(problem("MEAL_NOT_ON_MENU", `${name} is not on this week's menu.`, id));
    else if (!entry.available || kit?.status !== "published") problems.push(problem("MEAL_UNAVAILABLE", `${name} is not available this week.`, id));
    else if (!variantFor(kit, entry, servings)) problems.push(problem("SERVING_UNAVAILABLE", `${name} is not offered for ${servings} this week.`, id));
    if (!kit) continue;
    if (plan.categories.length && !(kit.categories ?? []).some((category) => plan.categories.some((allowed) => String(allowed) === String(category)))) {
      problems.push(problem("MEAL_NOT_IN_PLAN", `${name} is not part of this box plan.`, id));
    }
    if (plan.diets.length && !plan.diets.includes(kit.facts?.diet ?? "unspecified")) problems.push(problem("MEAL_NOT_IN_PLAN", `${name} is not part of this box plan.`, id));
    if (addOns.length && (!plan.allowAddOns || (plan.addOnCodes.length && addOns.some(({ code }) => !plan.addOnCodes.includes(code))))) {
      problems.push(problem("ADD_ON_NOT_ALLOWED", `This box plan does not allow those extras with ${name}.`, id));
    }
  }
  for (const [id, quantity] of counted) {
    const entry = menu.entries.find((item) => String(item.mealKit) === id);
    const most = Math.min(plan.maxPerRecipe, entry?.maxPerBox || Infinity);
    if (quantity > most) problems.push(problem("MEAL_REPEATED", `${kits.get(id)?.name ?? "A meal"} can be in a box ${most === 1 ? "once" : `${most} times`} at most.`, id));
  }
  return problems;
}

const variantFor = (kit, entry, servings) => kit?.configurations.find((variant) => variant.enabled && variant.servings === servings && (!entry?.skus.length || entry.skus.includes(variant.sku)));

/**
 * Measures ordinary cart lines and boxes against one pool of ingredients. Each box is
 * `{ ref, plan, menu, servings, meals, seenTotalMinor, subscription, problems }`, with the plan and menu
 * versions already chosen by the caller. A box with a problem has no price and cannot be ordered.
 */
export async function measureBasket({ items = [], boxes = [] }, session = null, options = {}) {
  if (!boxes.length) return { lines: (await measureLines(items, session, options)).lines, boxes: [] };
  const ids = [...new Set(boxes.flatMap((box) => box.meals.map(({ mealKit }) => String(mealKit))))];
  const kits = new Map((await MealKit.find({ _id: { $in: ids } }).select("name status categories configurations facts").session(session).lean()).map((kit) => [String(kit._id), kit]));
  const prepared = boxes.map((box) => {
    const usable = box.plan && box.menu;
    const problems = [...box.problems ?? [], ...(usable ? boxRuleProblems({ ...box, kits }) : [])];
    const meals = box.meals.map((meal) => {
      const entry = box.menu?.entries.find((item) => String(item.mealKit) === String(meal.mealKit));
      const variant = variantFor(kits.get(String(meal.mealKit)), entry, box.servings);
      return {
        meal, premiumMinor: entry?.premiumMinor ?? 0,
        item: {
          _id: new Types.ObjectId(), mealKit: meal.mealKit, configurationSku: variant?.sku ?? "NOT-OFFERED", addOns: lineAddOns(meal),
          quantity: meal.quantity, seenRevision: meal.seenRevision, name: meal.name,
        },
      };
    });
    return { box, problems, meals };
  });
  const measured = (await measureLines([...items, ...prepared.flatMap(({ meals }) => meals.map(({ item }) => item))], session, options)).lines;
  const byId = new Map(measured.map((line) => [line.id, line]));
  const results = prepared.map((entry) => boxResult(entry, byId));
  return { lines: [...measured.slice(0, items.length), ...results.flatMap(({ lines }) => lines)], boxes: results };
}

function boxResult({ box, problems, meals }, byId) {
  const chosen = meals.map((meal) => ({ ...meal, line: byId.get(String(meal.item._id)) }));
  const blockers = [...problems, ...chosen.flatMap(({ line }) => line.blocker ? [problem(line.blocker.code, `${line.kit.name} — ${line.blocker.message}`, line.productId)] : [])];
  // Stock that is short is shown, and stops the order, but does not change what the box costs.
  const unpriceable = blockers.some(({ code }) => !["INSUFFICIENT_STOCK", "UNKNOWN_AVAILABILITY"].includes(code));
  const price = !unpriceable && priceBox(box.plan, chosen.map(({ line, meal, premiumMinor }) => ({
    line, quantity: meal.quantity, premiumMinor, addOnsMinor: sumMinor(line.addOns.map(({ unitAmountMinor, quantity }) => multiplyMinor(unitAmountMinor, quantity))),
  })), box.servings, { subscription: box.subscription });
  const changed = price && Number.isInteger(box.seenTotalMinor) && box.seenTotalMinor !== price.totalMinor;
  const issues = [
    ...blockers,
    ...chosen.flatMap(({ line }) => line.issues.filter(({ code }) => code === "REVIEW_REQUIRED").map(({ code, message }) => problem(code, `${line.kit.name} — ${message}`, line.productId))),
    ...(changed ? [problem("PRICE_CHANGED", "The price of this box changed after you chose it.")] : []),
  ];
  const tag = { ref: box.ref, ...(box.plan && { plan: box.plan.plan, planName: box.plan.name, planVersion: box.plan.version }), ...(box.menu && { menu: box.menu.menu, menuVersion: box.menu.version }) };
  const rows = price ? price.lines : chosen.map(({ line, meal }) => ({ line, quantity: meal.quantity }));
  const lines = rows.map(({ line, quantity, boxUnitMinor, addOnsMinor }, index) => ({
    ...line, id: `${line.id}-${index}`, quantity, box: tag,
    baseUnitAmountMinor: price ? boxUnitMinor : null, unitAmountMinor: price ? boxUnitMinor + addOnsMinor : null,
    lineAmountMinor: price ? multiplyMinor(boxUnitMinor + addOnsMinor, quantity) : null,
    issues, blocker: blockers[0] ?? null, state: issues[0]?.code ?? "VALID", couponExcluded: box.plan?.couponsAllowed === false,
  }));
  return {
    ref: box.ref, box, lines, issues, price: price || null,
    meals: chosen.map(({ line, meal, premiumMinor }) => ({
      productId: String(meal.mealKit), name: line.kit.name, ...(line.kit.image && { image: line.kit.image }), ...(line.sku && { sku: line.sku }), ...(line.label && { label: line.label }),
      quantity: meal.quantity, premiumMinor, addOns: line.addOns, revision: line.revision,
    })),
  };
}

/* ---------- Boxes of a cart ---------- */

/** A cart box is sold at today's plan and today's menu. What it was chosen under is only compared. */
export async function cartBoxes(boxes, session = null, now = new Date()) {
  const resolved = [];
  for (const entry of boxes) {
    const problems = [];
    let plan = await currentPlan(entry.plan, now, session);
    let menu = await currentVersion(entry.menu, now, session);
    if (!plan) {
      problems.push(problem("BOX_UNAVAILABLE", "This box plan is no longer on sale."));
      plan = await planVersion(entry.plan, entry.planVersion, session);
    }
    if (!menu) {
      problems.push(problem("MENU_CLOSED", "This weekly menu was withdrawn."));
      menu = await menuVersion(entry.menu, entry.menuVersion, session);
    } else if (!selectionOpen(menu, now)) problems.push(problem("MENU_CLOSED", "The time to order from this weekly menu has passed."));
    resolved.push({ ref: String(entry._id), plan, menu, servings: entry.servings, meals: entry.meals, seenTotalMinor: entry.seenTotalMinor, problems, chosen: entry });
  }
  return resolved;
}

/** What a delivery area and date still have to allow. Returns the first reason against, or null. */
export function boxDeliveryProblem(result, { zone, date }) {
  const { plan, menu } = result.box;
  if (!plan || !menu) return "This box can no longer be ordered.";
  if (plan.zones.length && !plan.zones.some((id) => String(id) === String(zone))) return `${plan.name} is not delivered to this area.`;
  if (menu.zones.length && !menu.zones.some((id) => String(id) === String(zone))) return "This weekly menu is not for the area of your address.";
  if (date < menu.startDate || date > menu.endDate) return `Choose a delivery date from ${menu.startDate} to ${menu.endDate} for the meals of that week.`;
  return null;
}

/* ---------- Quote ---------- */

export const toMeals = (meals) => meals.map(({ productId, quantity, addOns = [] }) => ({
  mealKit: productId, quantity, addOns: addOns.map(({ addOnId, quantity: count }) => ({ code: addOnId, quantity: count })),
}));

/** The plan and menu that a new choice is made under, or the reason why none can be. */
export async function choiceContext({ planId, menuId }, now = new Date(), session = null) {
  const plan = await currentPlan(planId, now, session);
  if (!plan) throw new AppError(404, "PLAN_NOT_FOUND", "This box plan is not on sale.");
  const menu = await currentVersion(menuId, now, session);
  if (!menu) throw new AppError(404, "MENU_NOT_FOUND", "This weekly menu is not available.");
  if (!selectionOpen(menu, now)) throw new AppError(409, "MENU_CLOSED", "The time to choose from this weekly menu has passed.");
  return { plan, menu };
}

/** The first moment at which the food of a week is surely needed: the end of its first day in India. */
export const neededUntil = (menu) => new Date(Date.parse(`${menu.startDate}T23:59:59+05:30`));

export const boxPricing = (price) => price && {
  currency: "INR", baseMinor: price.baseMinor, savingMinor: price.savingMinor, surchargeMinor: price.surchargeMinor, addOnsMinor: price.addOnsMinor, subtotalMinor: price.totalMinor,
};

/** Delivery and tax for one box to an area, without a chosen window. Null when they cannot be known yet. */
export async function boxAmounts(plan, subtotalMinor, pincode, config) {
  const zone = pincode && config.checkout.tax ? await zoneFor(pincode) : null;
  if (!zone) return null;
  const charge = deliveryCharge(zone, {}, subtotalMinor);
  const amounts = checkoutAmounts({ subtotalMinor, deliveryMinor: plan.freeDelivery ? 0 : charge.deliveryMinor, tax: config.checkout.tax });
  return { deliveryMinor: amounts.deliveryMinor, taxMinor: amounts.taxMinor, totalMinor: amounts.totalMinor, taxMode: amounts.taxMode, ...(charge.missingMinor && { minimumMissingMinor: charge.missingMinor }) };
}

/** Prices a choice and lists what is wrong with it. It reads only, and reserves nothing. */
export async function quoteBox({ planId, menuId, servings, meals, purchase = "once", pincode }, config, now = new Date()) {
  const { plan, menu } = await choiceContext({ planId, menuId }, now);
  const subscription = purchase === "subscription";
  if (subscription && !plan.subscriptionEligible) throw new AppError(422, "PLAN_NOT_SUBSCRIBABLE", "This box plan cannot be subscribed to.");
  const { boxes: [result] } = await measureBasket({ boxes: [{ ref: "quote", plan, menu, servings, meals: toMeals(meals), subscription }] }, null, { until: neededUntil(menu) });
  const pricing = boxPricing(result.price), delivery = pricing && await boxAmounts(plan, pricing.subtotalMinor, pincode, config);
  return {
    planId: String(plan.plan), planVersion: plan.version, menuId: String(menu.menu), menuVersion: menu.version, servings, purchase,
    meals: result.meals, ...(pricing && { pricing: { ...pricing, ...delivery } }), problems: result.issues, valid: !result.issues.length,
    revision: fingerprintOf([plan.version, menu.version, servings, purchase, result.meals.map(({ productId, quantity, addOns, revision }) => [productId, quantity, addOns, revision]), pricing, delivery]),
    validUntil: menu.selectionDeadline, generatedAt: now,
  };
}
