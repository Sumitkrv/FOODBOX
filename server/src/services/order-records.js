import { OrderEmail, OrderOperation, OrderStatusHistory } from "../models/index.js";
import { orderTransitions, statusEvents } from "../models/order-status.js";
import { AppError } from "../utils/app-error.js";
import { recordAudit } from "./audit.js";
import { requireSameRequest } from "./stock-ledger.js";

/*
 * The one way an order changes its status, and the records that every change leaves behind. Everything
 * here joins the caller's transaction.
 */

/** Adds an event to the history of an order. Events are numbered, so two changes cannot write the same one. */
export async function recordEvent(order, { from, to = order.status, event = statusEvents[to], ...entry }, session) {
  const sequence = await OrderStatusHistory.countDocuments({ order: order._id }).session(session) + 1;
  await OrderStatusHistory.create([{ order: order._id, sequence, event, from, to, at: entry.at ?? new Date(), ...entry }], { session });
  // A step that repeats, such as a second dispatch, sends no second message.
  // An order that waits for its payment, or lapses without one, is not worth a message.
  if (from !== to && to !== "fulfillment_exception" && to !== "pending_payment" && !(from === "pending_payment" && to === "cancelled")) {
    await OrderEmail.updateOne({ order: order._id, status: to }, { $setOnInsert: { order: order._id, status: to } }, { upsert: true, session });
  }
}

/** Who did it, in the words of the history record. */
export const signature = ({ source, actor, role, key, requestId }) => ({ source, actor, actorRole: role, operationId: key, requestId });

/**
 * Moves an order to another status, saves it, and records the change. Only the changes in
 * `orderTransitions` are possible. The caller checks everything else that the change needs.
 */
export async function moveOrder(order, to, context, session, { reason, note, event } = {}) {
  const from = order.status, now = new Date();
  if (!orderTransitions[from].includes(to)) {
    throw new AppError(409, "INVALID_ORDER_TRANSITION", "That status does not follow the current fulfillment stage.");
  }
  order.status = to;
  order.expiryRetryAt = undefined;
  if (to === "delivered") order.deliveredAt = now;
  if (to === "cancelled") order.cancelledAt = now;
  await order.save({ session });
  await recordEvent(order, { from, event, at: now, reason, note, ...signature(context) }, session);
  await recordAudit(session, { actor: context.actor, service: context.service ?? "orders", requestId: context.requestId, operationId: context.key },
    { resourceType: "ORDER", action: to === "cancelled" ? "CANCELLED" : to === "fulfillment_exception" ? "EXCEPTION" : "STATUS_CHANGED", resource: order._id, label: `${from} to ${to}` });
}

/** Refuses a change that was made while looking at an older state of the order. */
export function requireVersion(order, version) {
  if (version !== undefined && (order.__v ?? 0) !== version) {
    throw new AppError(409, "ORDER_CHANGED", "This order changed. Refresh its details and try again.");
  }
}

/**
 * The order of an operation that was already done under this key, or null. The same key with other
 * content is refused.
 */
export async function previousOperation({ actor, key, fingerprint }, session = null) {
  if (!key) return null;
  const previous = await OrderOperation.findOne({ actor, key }).session(session).lean();
  if (previous) requireSameRequest(previous, fingerprint);
  return previous;
}

export const recordOperation = ({ actor, key, fingerprint, kind, order, requestId }, session) =>
  key && OrderOperation.create([{ actor, key, fingerprint, kind, order, requestId }], { session });

/** Two requests with the same key arrived together. The second run finds what the first one saved. */
export async function retryDuplicate(attempt) {
  try {
    return await attempt();
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.key) throw error;
    return attempt();
  }
}
