import { Order, Subscription, SubscriptionCycle, SubscriptionEvent } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { cycleTransitions, subscriptionTransitions } from "../utils/subscription-fields.js";

/*
 * The one way a subscription or one of its deliveries changes its state, and the history that every
 * change leaves behind. Everything here joins the caller's transaction, and nothing calls the gateway.
 */

export const recordSubscriptionEvent = (session, subscription, { type, cycle, source = "system", actor, note, requestId }) =>
  SubscriptionEvent.create([{ subscription, cycle, type, source, actor, note, requestId }], { session });

/** Changes the state of a subscription. Only the changes in `subscriptionTransitions` are possible. */
export function moveSubscription(subscription, to) {
  if (subscription.status === to) return false;
  if (!subscriptionTransitions[subscription.status].includes(to)) {
    throw new AppError(409, "INVALID_SUBSCRIPTION_STATE", "This is not possible for the subscription in its present state.");
  }
  subscription.status = to;
  return true;
}

/** Changes the state of one delivery. `reason` says why, and is cleared by a change without one. */
export function moveCycle(cycle, to, reason) {
  if (cycle.status !== to && !cycleTransitions[cycle.status].includes(to)) {
    throw new AppError(409, "CYCLE_NOT_EDITABLE", "This delivery can no longer be changed like that.");
  }
  cycle.status = to;
  cycle.reason = reason;
}

/** An order of a delivery needs a key of its own for each try, also after an earlier one lapsed. */
export async function cycleOrderFields(checkout, session) {
  if (!checkout.cycle) return { cart: checkout.cart };
  const tries = await Order.countDocuments({ subscription: checkout.subscription, cycle: checkout.cycle }).session(session);
  return { subscription: checkout.subscription, cycle: checkout.cycle, cycleKey: `${checkout.cycle}:${tries + 1}` };
}

/** The checkout of a delivery ended without an order. The delivery is open again. */
export async function releaseCycle(checkout, session) {
  const cycle = await SubscriptionCycle.findById(checkout.cycle).session(session);
  if (!cycle || String(cycle.checkoutSession) !== String(checkout._id)) return;
  cycle.checkoutSession = undefined;
  if (cycle.status === "AWAITING_PAYMENT") moveCycle(cycle, cycle.deadline > new Date() ? "UPCOMING" : "LOCKED");
  await cycle.save({ session });
}

/** The one order of a delivery is confirmed. */
export async function confirmCycle(checkout, { order, payment, actor, requestId }, session) {
  const cycle = await SubscriptionCycle.findById(checkout.cycle).session(session);
  moveCycle(cycle, "ORDER_CONFIRMED");
  cycle.set({ order, payment, checkoutSession: checkout._id });
  await cycle.save({ session });
  await recordSubscriptionEvent(session, cycle.subscription, { type: "ORDER_CONFIRMED", cycle: cycle._id, actor, requestId });
  // The first box that was paid for, or agreed to be paid at the door, shows that the agreement is in use.
  const subscription = await Subscription.findById(cycle.subscription).session(session);
  if (subscription.notice?.code === "PAYMENT_DUE") {
    subscription.notice = undefined;
    await subscription.save({ session });
  }
}
