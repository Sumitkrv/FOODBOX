import { commerceTransaction } from "../config/commerce-transaction.js";
import { CheckoutSession, DeliverySlot, DeliveryZone, MealKit, Subscription, SubscriptionCycle } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayOf, dayStart, timeOf } from "../utils/india-time.js";
import { openCycles } from "../utils/subscription-fields.js";
import { planVersion } from "./box-plans.js";
import { boxAmounts, boxRuleProblems, measureBasket } from "./boxes.js";
import { checkoutState, holdCheckout } from "./checkout.js";
import { clearOverdue, endHeld } from "./checkout-holds.js";
import { closesAt } from "./delivery-rules.js";
import { cycleSource } from "./cycle-basket.js";
import { moveCycle, recordSubscriptionEvent } from "./cycle-records.js";
import { menusFor, visibleVersions } from "./menus.js";
import { stockChanged } from "./stock-changes.js";
import { horizonDate, nextOccurrence, occurrencesBetween } from "./schedule.js";

/*
 * The deliveries of a subscription: making them ahead of time, giving each its weekly menu, locking the
 * choice at the deadline, and holding the food when one is about to be paid. Every step can run again, or
 * run twice at once, without making a second delivery or a second order.
 */

/** Subscriptions that still get new deliveries. A paused one gets none. */
export const delivering = ["ACTIVE", "PAUSE_REQUESTED", "PAST_DUE"];

export const kitsFor = async (meals, session = null) => new Map(
  (await MealKit.find({ _id: { $in: meals.map(({ mealKit }) => mealKit) } }).select("name status categories configurations facts").session(session).lean()).map((kit) => [String(kit._id), kit]),
);

/** The delivery window of a date that starts at the customer's preferred time, or null. */
export async function preferredSlot(subscription, date, session = null) {
  const slots = await DeliverySlot.find({ zone: subscription.zone, date, status: "active" }).sort({ startsAt: 1, _id: 1 }).limit(48).session(session).lean();
  return slots.find((slot) => timeOf(slot.startsAt) === subscription.deliveryTime) ?? null;
}

/** The menu of one delivery: for the area, on those days, and open to this plan. */
export function menuOfDate(versions, subscription, date) {
  return menusFor(versions, subscription.zone).find((menu) => menu.startDate <= date && date <= menu.endDate
    && (!menu.plans.length || menu.plans.some((plan) => String(plan) === String(subscription.plan)))) ?? null;
}

/** With automatic payment the amount never changes, so nothing that costs extra can be chosen. */
export function fixedAmountProblems(menu, meals) {
  const extra = meals.some((meal) => meal.addOns?.length);
  const premium = meals.some((meal) => menu.entries.find((entry) => String(entry.mealKit) === String(meal.mealKit))?.premiumMinor);
  return [
    ...(extra ? [{ code: "ADD_ON_NOT_ALLOWED", message: "Extras are not available with automatic payment." }] : []),
    ...(premium ? [{ code: "MEAL_NOT_IN_PLAN", message: "Meals with a surcharge are not available with automatic payment." }] : []),
  ];
}

/** Everything that is wrong with a choice of meals for one delivery. */
export async function choiceProblems(subscription, menu, meals, session = null) {
  const plan = await planVersion(subscription.plan, subscription.planVersion, session);
  const problems = boxRuleProblems({ plan, menu, servings: subscription.servings, meals, kits: await kitsFor(meals, session) });
  if (subscription.billingMode === "AUTO_RENEWAL") problems.push(...fixedAmountProblems(menu, meals));
  return problems;
}

/* ---------- Making and preparing deliveries ---------- */

/** Creates the deliveries up to the planning horizon that do not exist yet. Returns how many were new. */
export async function generateCycles(subscription, config, now = new Date(), session = null) {
  const today = dayOf(now), { anchorDate, frequency } = subscription;
  const planned = occurrencesBetween(anchorDate, frequency, today, horizonDate(now, config.subscriptions.lookaheadDays));
  // The next date is always known, also when it lies past the horizon.
  if (!planned.length) planned.push(nextOccurrence(anchorDate, frequency, today));
  let created = 0;
  for (const { number, date } of planned) {
    const { upsertedCount } = await SubscriptionCycle.updateOne({ subscription: subscription._id, date },
      { $setOnInsert: { subscription: subscription._id, user: subscription.user, number, date, status: "UPCOMING", meals: [], items: [] } },
      { upsert: true, session });
    created += upsertedCount;
  }
  return created;
}

export const deadlineOf = (menu, date, slot, zone) => new Date(Math.min(+menu.selectionDeadline, slot && zone ? +closesAt(slot, zone) : +dayStart(date)));

export const orderLine = (line) => ({
  mealKit: line.kit.id, slug: line.kit.slug, name: line.kit.name, configurationSku: line.sku, configurationLabel: line.label, servings: line.servings,
  recipeVersion: line.recipeVersion, quantity: line.quantity, baseUnitAmountMinor: line.baseUnitAmountMinor, addOns: line.addOns, lineAmountMinor: line.lineAmountMinor,
  box: line.box,
});

/** What the box of a delivery contains and costs, as a snapshot. Null when it cannot be priced. */
export async function priceCycle(subscription, menu, meals, config, ref, session = null) {
  const plan = await planVersion(subscription.plan, subscription.planVersion, session);
  const { boxes: [result], lines } = await measureBasket({ boxes: [{ ref, plan, menu, servings: subscription.servings, meals, subscription: true }] }, session);
  if (!result.price) return null;
  const subtotalMinor = result.price.totalMinor, items = lines.map(orderLine);
  if (subscription.billingMode === "AUTO_RENEWAL") {
    const { deliveryMinor, taxMinor, totalMinor, taxMode, includedTaxMinor } = subscription.agreement;
    if (subtotalMinor !== subscription.agreement.subtotalMinor) return null;
    return { items, pricing: { currency: "INR", subtotalMinor, discountMinor: 0, deliveryMinor, taxMinor, totalMinor, taxMode, ...(Number.isInteger(includedTaxMinor) && { includedTaxMinor }) } };
  }
  const zone = await DeliveryZone.findById(subscription.zone).select("postalCodes").session(session).lean();
  const amounts = zone && await boxAmounts(plan, subtotalMinor, zone.postalCodes[0], config);
  if (!amounts) return { items };
  const { deliveryMinor, taxMinor, totalMinor, taxMode } = amounts;
  return { items, pricing: { currency: "INR", subtotalMinor, discountMinor: 0, deliveryMinor, taxMinor, totalMinor, taxMode } };
}

/** Takes the usual box for a delivery without a choice, when the customer agreed to that and it is allowed. */
async function useDefaultMeals(cycle, subscription, menu, now, session) {
  if (!subscription.useDefaults || !subscription.meals.length) return false;
  const meals = subscription.meals.map((meal) => meal.toObject());
  if ((await choiceProblems(subscription, menu, meals, session)).length) return false;
  cycle.set({ meals, selectionSource: "DEFAULT", selectedAt: now });
  return true;
}

/** Brings one delivery up to date: its menu, its deadline, and whether its choice is locked or its time is over. */
export async function advanceCycle(cycle, subscription, versions, config, now = new Date(), session = null) {
  const today = dayOf(now);
  if (!openCycles.includes(cycle.status) || cycle.checkoutSession) return false;
  const before = JSON.stringify(cycle.toObject());
  const editable = ["UPCOMING", "SELECTION_REQUIRED"].includes(cycle.status) && (!cycle.deadline || cycle.deadline > now);
  if (cycle.date < today) {
    moveCycle(cycle, "EXPIRED", cycle.status === "SELECTION_REQUIRED" || !cycle.meals.length ? "SELECTION_MISSED" : "PAYMENT_MISSED");
  } else if (editable) {
    const menu = menuOfDate(versions, subscription, cycle.date);
    if (!menu) {
      cycle.set({ menu: undefined, menuVersion: undefined, deadline: undefined });
      moveCycle(cycle, "UPCOMING", "NO_MENU");
    } else {
      const slot = await preferredSlot(subscription, cycle.date, session), zone = await DeliveryZone.findById(subscription.zone).session(session).lean();
      cycle.set({ menu: menu.menu, menuVersion: menu.version, deadline: deadlineOf(menu, cycle.date, slot, zone), slot: slot?._id, startsAt: slot?.startsAt, endsAt: slot?.endsAt });
      if (cycle.deadline <= now) await lockCycle(cycle, subscription, menu, config, now, session);
      else moveCycle(cycle, cycle.meals.length || subscription.useDefaults ? "UPCOMING" : "SELECTION_REQUIRED", slot ? undefined : "NO_WINDOW");
    }
  } else if (["UPCOMING", "SELECTION_REQUIRED"].includes(cycle.status) && cycle.reason !== "SELECTION_MISSED" && cycle.reason !== "MEALS_UNAVAILABLE") {
    const menu = versions.find((version) => String(version.menu) === String(cycle.menu) && version.version === cycle.menuVersion)
      ?? menuOfDate(versions, subscription, cycle.date);
    if (menu) await lockCycle(cycle, subscription, menu, config, now, session);
    else moveCycle(cycle, "SELECTION_REQUIRED", "SELECTION_MISSED");
  }
  if (JSON.stringify(cycle.toObject()) === before) return false;
  await cycle.save({ session });
  return true;
}

/** At the deadline the choice stands as it is, or nothing is sent and nothing is charged. */
async function lockCycle(cycle, subscription, menu, config, now, session) {
  if (!cycle.meals.length && !await useDefaultMeals(cycle, subscription, menu, now, session)) {
    moveCycle(cycle, "SELECTION_REQUIRED", "SELECTION_MISSED");
    return;
  }
  const meals = cycle.meals.map((meal) => meal.toObject());
  const price = !(await choiceProblems(subscription, menu, meals, session)).length && await priceCycle(subscription, menu, meals, config, cycle.id, session);
  if (!price) {
    moveCycle(cycle, "SELECTION_REQUIRED", "MEALS_UNAVAILABLE");
    return;
  }
  cycle.set({ items: price.items, pricing: price.pricing });
  moveCycle(cycle, "LOCKED");
  await recordSubscriptionEvent(session, cycle.subscription, { type: "SELECTION_LOCKED", cycle: cycle._id });
}

/** Makes the deliveries ahead, and brings every one that can still change up to date. */
export async function refreshCycles(subscription, config, now = new Date()) {
  if (delivering.includes(subscription.status)) await generateCycles(subscription, config, now);
  const versions = await visibleVersions(now);
  const cycles = await SubscriptionCycle.find({ subscription: subscription._id, status: { $in: openCycles }, checkoutSession: { $exists: false } }).sort({ date: 1 }).limit(40);
  for (const cycle of cycles) {
    await advanceCycle(cycle, subscription, versions, config, now).catch((error) => {
      // Somebody else changed it in the same moment. The next round sees the result.
      if (error.name !== "VersionError") throw error;
    });
  }
}

/* ---------- Pause, cancellation, and resume ---------- */

/** Says whether a payment is under way for a delivery that has not become an order. */
export async function paymentUnderWay(subscriptionId, session, cycleId) {
  const filter = { subscription: subscriptionId, status: "HELD", paymentStartedAt: { $exists: true }, expiresAt: { $gt: new Date() }, ...(cycleId && { cycle: cycleId }) };
  return Boolean(await CheckoutSession.exists(filter).session(session));
}

/**
 * Takes deliveries that have no order off the schedule and gives back what they hold. Confirmed orders
 * stay as they are and are cancelled, if at all, by the order rules.
 */
export async function closeCycles(subscription, reason, context, session, filter = {}) {
  const open = await SubscriptionCycle.find({ subscription: subscription._id, status: { $in: openCycles }, date: { $gte: dayOf(new Date()) }, ...filter }).select("_id checkoutSession").session(session).lean();
  for (const { _id, checkoutSession } of open) {
    if (checkoutSession) await endHeld(checkoutSession, "CANCELLED", "SUBSCRIPTION_CHANGED", context, session);
    const cycle = await SubscriptionCycle.findById(_id).session(session);
    moveCycle(cycle, "SKIPPED", reason);
    cycle.checkoutSession = undefined;
    await cycle.save({ session });
  }
  return open.length;
}

/** Puts deliveries back that were taken off for these reasons and whose time to choose has not passed. */
export async function reviveCycles(subscription, reasons, session, now = new Date()) {
  const skipped = await SubscriptionCycle.find({ subscription: subscription._id, status: "SKIPPED", reason: { $in: reasons }, date: { $gt: dayOf(now) }, $or: [{ deadline: { $exists: false } }, { deadline: null }, { deadline: { $gt: now } }] }).session(session);
  for (const cycle of skipped) {
    moveCycle(cycle, "UPCOMING");
    cycle.set({ items: [], pricing: undefined, deadline: undefined, menu: undefined, menuVersion: undefined });
    await cycle.save({ session });
  }
}

/* ---------- Holding the food ---------- */

const notReady = (message) => new AppError(409, "CYCLE_NOT_READY", message);

/**
 * Holds the food, the delivery place, and the price of one delivery, so that it can be paid. All of it is
 * one transaction. A delivery that is held already returns that checkout.
 */
export async function prepareCycleCheckout(cycleId, { slotId, key, requestFingerprint, until, context, charged = false }, config) {
  const first = await SubscriptionCycle.findById(cycleId).select("user slot").lean();
  await clearOverdue({ $or: [{ user: first.user }, ...(slotId ?? first.slot ? [{ slot: slotId ?? first.slot }] : [])] });
  const result = await commerceTransaction(async (session) => {
    const cycle = await SubscriptionCycle.findById(cycleId).session(session);
    const subscription = await Subscription.findById(cycle.subscription).session(session);
    // A charge that was under way when the customer paused is still honoured with its box.
    if (!delivering.includes(subscription.status) && !(charged && ["PAUSED", "RECONCILIATION_REQUIRED"].includes(subscription.status))) throw new AppError(409, "INVALID_SUBSCRIPTION_STATE", "This subscription does not deliver at the moment.");
    if (cycle.checkoutSession) {
      const open = await CheckoutSession.findById(cycle.checkoutSession).session(session);
      if (open?.status === "HELD" && (open.paymentStartedAt || open.expiresAt > new Date())) return { checkout: open };
    }
    if (!["UPCOMING", "LOCKED", "FAILED", "AWAITING_PAYMENT"].includes(cycle.status)) throw notReady("This delivery cannot be paid as it is. Check its details.");
    if (!cycle.menu) throw notReady("There is no weekly menu for this delivery yet.");
    if (!cycle.meals.length) {
      const menu = (await visibleVersions(new Date(), session)).find((version) => String(version.menu) === String(cycle.menu));
      if (!menu || !await useDefaultMeals(cycle, subscription, menu, new Date(), session)) throw notReady("Choose the meals of this delivery first.");
    }
    const slot = slotId ? { _id: slotId } : await preferredSlot(subscription, cycle.date, session);
    if (!slot) throw new AppError(409, "SLOT_UNAVAILABLE", "No delivery window at your preferred time is open for this date. Choose another window.");
    // The source reads the delivery from the database, so what changed above is stored first.
    await cycle.save({ session });
    const source = await cycleSource(cycle.id, session);
    const state = await checkoutState(cycle.user, source, { addressId: subscription.address, slotId: String(slot._id) }, config, { session });
    if (state.slot.date !== cycle.date) throw new AppError(409, "SLOT_UNAVAILABLE", "Choose a delivery window on the date of this delivery.");
    const held = await holdCheckout(session, { user: cycle.user, source, state, key, requestFingerprint, until, context });
    const current = await SubscriptionCycle.findById(cycleId).session(session);
    moveCycle(current, "AWAITING_PAYMENT");
    current.set({ checkoutSession: held.checkout._id, items: state.items.map(({ recipe, contentRevision, image, discountMinor, taxMinor, totalMinor, ...item }) => item),
      pricing: state.pricing, slot: state.slot._id, startsAt: state.slot.startsAt, endsAt: state.slot.endsAt });
    await current.save({ session });
    await recordSubscriptionEvent(session, current.subscription, { type: "CHECKOUT_PREPARED", cycle: current._id, actor: context.actor, requestId: context.requestId });
    return held;
  });
  if (result.ingredients) await stockChanged(result.ingredients);
  return result.checkout;
}
