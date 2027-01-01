import { Subscription, SubscriptionCycle, WeeklyMenu } from "../models/index.js";
import { measureBasket } from "./boxes.js";
import { planVersion } from "./box-plans.js";
import { openHold } from "./checkout-holds.js";
import { menuVersion } from "./menus.js";

/*
 * One delivery of a subscription as something that can be checked out. It uses the plan version that
 * the customer accepted and the menu version that the choice was made from, never newer ones.
 */

/** The box of a delivery, under the rules that were agreed. */
export async function cycleBox(subscription, cycle, session = null) {
  const plan = await planVersion(subscription.plan, subscription.planVersion, session);
  const menu = cycle.menu ? await menuVersion(cycle.menu, cycle.menuVersion, session) : null;
  const withdrawn = menu && await WeeklyMenu.exists({ _id: cycle.menu, status: "ARCHIVED" }).session(session);
  const problems = !menu || withdrawn ? [{ code: "MENU_CLOSED", message: "The weekly menu of this delivery was withdrawn." }] : [];
  return { ref: cycle.id, plan, menu, servings: subscription.servings, meals: cycle.meals, subscription: true, problems };
}

/** The source of a checkout for one delivery, or null when the records are gone. */
export async function cycleSource(cycleId, session = null) {
  const cycle = await SubscriptionCycle.findById(cycleId).session(session);
  const subscription = cycle && await Subscription.findById(cycle.subscription).session(session);
  if (!subscription) return null;
  const hold = await openHold(subscription.user, session, cycle.id);
  const box = await cycleBox(subscription, cycle, session);
  return {
    holder: cycle.id, hold, cycle, subscription,
    fields: { subscription: subscription._id, cycle: cycle._id },
    isEmpty: () => !cycle.meals.length,
    measure: (active, until) => measureBasket({ boxes: [box] }, active, { until, credit: hold?.stock }),
    // Coupons belong to the cart. A delivery of a subscription has its plan discount only.
    promotion: () => null,
    // With automatic payment the amount is the one that was authorised, whatever the shop charges now.
    ...(subscription.billingMode === "AUTO_RENEWAL" && { agreed: subscription.agreement }),
  };
}
