import { afterCommit, commerceTransaction } from "../config/commerce-transaction.js";
import { CheckoutSession, CouponRedemption, InventoryReservation, Order, Payment } from "../models/index.js";
import { checkoutEndings } from "../utils/delivery-fields.js";
import { recordAudit } from "./audit.js";
import { releaseRedemption } from "./coupons.js";
import { releaseCycle } from "./cycle-records.js";
import { moveOrder } from "./order-records.js";
import { scheduleCheck } from "./payment-jobs.js";
import { moveStatus, recordPaymentEvent } from "./payment-records.js";
import { expireReservation, invalidateReservation, releaseReservation } from "./reservations.js";
import { releaseSlot } from "./slot-holds.js";
import { stockChanged } from "./stock-changes.js";

/*
 * What a prepared checkout keeps reserved, and the one way to give all of it back. Ingredients, the
 * place in the slot, and the use of the coupon always end together, in one transaction.
 */

/** Marks the ingredient reservations that only their checkout may end. */
export const checkoutService = "checkout-session";
export const holdOperation = (checkout) => `checkout:${checkout}`;
export const checkoutOf = (operationId) => operationId.slice(holdOperation("").length);
const keepEndedDays = 90;

/**
 * The open checkout of the cart, or of one delivery of a subscription, with what it holds, so that nobody
 * competes with their own hold.
 */
export async function openHold(user, session = null, holder = "cart") {
  const checkout = await CheckoutSession.findOne({ user, holder, status: "HELD" }).select("slot fingerprint expiresAt paymentStartedAt inventoryReservation couponRedemption").session(session).lean();
  if (!checkout) return null;
  const reservation = await InventoryReservation.findById(checkout.inventoryReservation).select("state requirements").session(session).lean();
  return {
    id: String(checkout._id), slot: String(checkout.slot), fingerprint: checkout.fingerprint, expiresAt: checkout.expiresAt, paying: Boolean(checkout.paymentStartedAt),
    stock: new Map(reservation?.state === "HELD" ? reservation.requirements.map(({ ingredient, quantityMilli }) => [String(ingredient), quantityMilli]) : []),
    ...(checkout.couponRedemption && { redemption: holdOperation(checkout._id) }),
  };
}

const releaseStock = {
  CANCELLED: (id, operationId, reason, context, session) => releaseReservation(id, { operationId, reason }, context, session),
  INVALIDATED: (id, operationId, reason, context, session) => invalidateReservation(id, { operationId, reason }, context, session),
  EXPIRED: (id, operationId, reason, context, session) => expireReservation(id, context, session),
};

/**
 * An online order waits for its payment on the holds of its checkout. It closes with them. A payment that
 * arrives afterwards is still recorded, and marked as money to return.
 */
async function closePendingOrder(checkout, cancellation, context, session) {
  if (!checkout.paymentStartedAt) return;
  const order = await Order.findOne({ checkoutSession: checkout._id, status: "pending_payment" }).session(session);
  if (!order) return;
  const { source, actor, reason } = cancellation;
  order.cancellation = { source, actor, reason };
  await moveOrder(order, "cancelled", { source, actor, requestId: context.requestId, service: "checkout" }, session, { reason });
  const payment = await Payment.findOne({ order: order._id }).session(session);
  if (!payment) return;
  const from = payment.status;
  // An authorised payment keeps its state: the money is still with the bank and may be captured.
  if (["pending_payment", "failed"].includes(from) && moveStatus(payment, "cancelled")) {
    await recordPaymentEvent(session, payment, { type: "PAYMENT_WINDOW_CLOSED", from, source: source === "customer" ? "customer" : "system", note: reason });
    await payment.save({ session });
  }
  await scheduleCheck("payment", payment._id, { delaySeconds: 60, session });
}

/**
 * Ends an open checkout inside the caller's transaction and gives everything back. A checkout that
 * already ended is left alone, so a cancellation and the expiry can arrive together without harm.
 */
export async function endHeld(id, status, endReason, context, session, cancellation) {
  const checkout = await CheckoutSession.findById(id).session(session);
  if (checkout?.status !== "HELD") return null;
  const by = { service: "checkout", ...context }, reason = checkoutEndings[endReason], now = new Date();
  const { reservation } = await releaseStock[status](checkout.inventoryReservation, `${holdOperation(id)}:${status.toLowerCase()}`, reason, by, session);
  if (reservation.state === "HELD") throw new Error("The ingredients of this checkout are still held.");
  await releaseSlot(checkout.slotReservation, { state: status === "CANCELLED" ? "RELEASED" : status, reason }, session);
  if (checkout.couponRedemption) await releaseRedemption(holdOperation(id), { reason }, session);
  // A checkout with a payment keeps its record: the order and any late money still point at it.
  checkout.set({ status, endReason, endedAt: now, ...(status === "CANCELLED" && { cancelledAt: now }), ...(!checkout.paymentStartedAt && { purgeAt: new Date(+now + keepEndedDays * 86_400_000) }) });
  await checkout.save({ session });
  if (checkout.cycle) await releaseCycle(checkout, session);
  await closePendingOrder(checkout, cancellation ?? { source: endReason === "CUSTOMER_CANCELLED" ? "customer" : "system", actor: context.actor, reason }, context, session);
  await recordAudit(session, { ...by, operationId: holdOperation(id) }, { resourceType: "CHECKOUT", action: status, resource: checkout._id, label: endReason });
  afterCommit(session, () => stockChanged(reservation.requirements.map(({ ingredient }) => ingredient)));
  return checkout;
}

/** Ends a checkout whose time ran out. The time is read again inside the transaction. */
export const expireCheckout = (id, context = { service: "expiry-sweep" }) => commerceTransaction(async (session) => {
  const due = await CheckoutSession.exists({ _id: id, status: "HELD", expiresAt: { $lte: new Date() } }).session(session);
  return due ? endHeld(id, "EXPIRED", "TIME_RAN_OUT", context, session) : null;
});

export const invalidateCheckout = (id, endReason, context) => commerceTransaction((session) => endHeld(id, "INVALIDATED", endReason, context, session));

/** Makes room that overdue checkouts still take up, without waiting for the next round of the background job. */
export async function clearOverdue(filter) {
  const overdue = await CheckoutSession.find({ ...filter, status: "HELD", expiresAt: { $lte: new Date() } }).sort({ expiresAt: 1 }).limit(20).select("_id").lean();
  for (const { _id } of overdue) await expireCheckout(_id);
}

export const redemptionOperation = async (id, session) => (await CouponRedemption.findById(id).select("operationId").session(session).lean())?.operationId;
