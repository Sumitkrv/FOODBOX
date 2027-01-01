import { commerceTransaction, afterCommit } from "../config/commerce-transaction.js";
import { CheckoutSession, InventoryReservation, Order, Payment, PaymentAttempt, SlotReservation } from "../models/index.js";
import { selectionKey } from "../models/cart.js";
import { recordAudit } from "./audit.js";
import { activeCart } from "./cart.js";
import { endHeld, holdOperation } from "./checkout-holds.js";
import { confirmRedemption } from "./coupons.js";
import { confirmCycle } from "./cycle-records.js";
import { moveOrder } from "./order-records.js";
import { scheduleCheck } from "./payment-jobs.js";
import { amountOwed, moveStatus, recordPaymentEvent, refreshAttention } from "./payment-records.js";
import { blockedAllocations, commitReservation } from "./reservations.js";
import { commitSlot } from "./slot-holds.js";
import { stockChanged } from "./stock-changes.js";

/*
 * The one place where a payment changes the records of FOODBOX. The browser's confirmation, the webhook,
 * the reconciliation job, and an administrator all come through here, so there is one set of rules.
 * What the provider reports is applied once: the same report again changes nothing, and an older one
 * cannot undo a newer state.
 */

// How far a try has come. A failed payment can still be authorised late, and an authorised one captured.
const progress = { created: 0, failed: 1, authorized: 2, captured: 3, refunded: 4 };

const failureText = "The payment attempt did not succeed.";
const lateText = "The reserved time ran out before the payment arrived.";

/** Removes what was bought, and keeps everything that was added to the cart since. */
async function clearBought(order, checkout, session) {
  const cart = await activeCart(order.user, session);
  if (!cart) return;
  // A meal of a box never takes a line of the same meal out of the cart.
  const bought = new Map(order.items.filter((item) => !item.box).map((item) => [selectionKey(item), item.quantity]));
  const kept = [];
  for (const line of cart.items) {
    const quantity = bought.get(selectionKey(line)) ?? 0;
    if (line.quantity <= quantity) continue;
    if (quantity) line.quantity -= quantity;
    kept.push(line);
  }
  cart.items = kept;
  const boxes = new Set(order.items.map((item) => item.box?.ref).filter(Boolean));
  cart.boxes = cart.boxes.filter((box) => !boxes.has(String(box._id)));
  if (checkout.coupon && String(cart.coupon) === String(checkout.coupon)) cart.coupon = undefined;
  await cart.save({ session });
}

/** Why a paid order can no longer be confirmed, or null. Nothing is reserved again behind the customer's back. */
async function obstacle(checkout, session) {
  if (checkout?.status !== "HELD") return { reason: lateText };
  if (checkout.expiresAt <= new Date()) return { reason: lateText, end: ["EXPIRED", "TIME_RAN_OUT"] };
  const reservation = await InventoryReservation.findById(checkout.inventoryReservation).session(session);
  const gone = { reason: "The reserved ingredients could no longer be used.", end: ["INVALIDATED", "ITEM_UNAVAILABLE"] };
  if (reservation?.state !== "HELD" || reservation.expiresAt <= new Date()) return gone;
  if ((await blockedAllocations(reservation, session, checkout.delivery.endsAt)).length) return gone;
  const place = await SlotReservation.findById(checkout.slotReservation).session(session);
  if (place?.state !== "HELD") return { reason: "The delivery place was no longer held.", end: ["INVALIDATED", "SLOT_UNAVAILABLE"] };
  return null;
}

/** Turns a paid order into a confirmed one, taking over everything its checkout holds. Returns why not, if it cannot. */
async function confirmOrder(payment, context, session) {
  const order = await Order.findById(payment.order).session(session);
  if (order.status !== "pending_payment") return "The order was closed before the payment arrived.";
  const checkout = await CheckoutSession.findById(order.checkoutSession).session(session);
  const problem = await obstacle(checkout, session);
  if (problem) {
    // Ending the checkout gives everything back once and closes the order with it.
    if (problem.end) await endHeld(checkout._id, ...problem.end, { service: "payments" }, session);
    return problem.reason;
  }
  const by = { actor: order.user, service: "payments", requestId: context.requestId };
  await commitReservation(checkout.inventoryReservation, { operationId: `order:${order.id}:commit`, order: order._id }, by, session);
  await commitSlot(checkout.slotReservation, { order: order._id }, session);
  if (checkout.couponRedemption) await confirmRedemption(holdOperation(checkout.id), { order: order._id }, session);
  const now = new Date();
  order.set({ stockState: "reserved", confirmedAt: now, paymentDueAt: undefined });
  await moveOrder(order, "confirmed", { source: "system", service: "payments", requestId: context.requestId }, session, { note: "Payment verified." });
  checkout.set({ status: "CONSUMED", endedAt: now, order: order._id });
  await checkout.save({ session });
  await recordAudit(session, { ...by, operationId: holdOperation(checkout.id) }, { resourceType: "CHECKOUT", action: "CONSUMED", resource: checkout._id, label: "CONSUMED" });
  if (checkout.cycle) await confirmCycle(checkout, { order: order._id, payment: payment._id, requestId: context.requestId }, session);
  else await clearBought(order, checkout, session);
  const reservation = await InventoryReservation.findById(checkout.inventoryReservation).select("requirements").session(session).lean();
  afterCommit(session, () => stockChanged(reservation.requirements.map(({ ingredient }) => ingredient)));
  return null;
}

async function saveAttempt(payment, observed, source, session) {
  const key = { provider: payment.provider, providerAccount: payment.providerAccount, providerPaymentId: observed.providerPaymentId };
  let attempt = await PaymentAttempt.findOne(key).session(session);
  if (attempt && String(attempt.payment) !== payment.id) return { attempt: null };
  const news = !attempt || progress[observed.status] > progress[attempt.status];
  if (!news) return { attempt, news };
  attempt ??= new PaymentAttempt({ ...key, payment: payment._id, order: payment.order, providerOrderId: payment.providerOrderId, source });
  attempt.set({
    status: observed.status, amountMinor: observed.amountMinor, currency: observed.currency,
    ...(observed.instrument && { instrument: observed.instrument }), errorCode: observed.errorCode, errorReason: observed.errorReason,
    ...(observed.status === "captured" && { capturedAt: new Date() }),
  });
  return { attempt, news };
}

async function applyCapture(payment, attempt, context, session) {
  const from = payment.status, entry = { providerPaymentId: attempt.providerPaymentId, amountMinor: attempt.amountMinor, source: context.source, actor: context.actor, requestId: context.requestId };
  if (attempt.amountMinor !== payment.amountMinor || attempt.currency !== payment.currency) {
    moveStatus(payment, "reconciliation_required");
    await recordPaymentEvent(session, payment, { ...entry, type: "AMOUNT_MISMATCH", from });
    return "mismatch";
  }
  if (payment.capturedMinor) {
    // The order is paid already. This is a second charge, which has to go back.
    attempt.extra = true;
    await attempt.save({ session });
    await recordPaymentEvent(session, payment, { ...entry, type: "EXTRA_CAPTURE", from });
    return "extra";
  }
  payment.set({ capturedMinor: attempt.amountMinor, capturedAt: new Date(), providerPaymentId: attempt.providerPaymentId, instrument: attempt.instrument, lastFailure: undefined });
  moveStatus(payment, "captured");
  await recordPaymentEvent(session, payment, { ...entry, type: "PAYMENT_CAPTURED", from });
  await recordAudit(session, { actor: context.actor, service: "payments", requestId: context.requestId }, { resourceType: "PAYMENT", action: "CAPTURED", resource: payment._id, label: context.source });
  // Saved first: closing a lapsed order reads this record, and has to see that the money arrived.
  await payment.save({ session });
  const problem = await confirmOrder(payment, context, session);
  if (!problem) return "confirmed";
  payment.refundDueMinor = amountOwed(payment);
  await recordPaymentEvent(session, payment, { ...entry, type: "LATE_CAPTURE", from: payment.status, note: problem });
  return "late";
}

/**
 * Applies what the provider says about one payment. `observed` comes from a signature-checked webhook or
 * from the provider's API, never from the browser. Returns `{ matched: false }` for an order that is not ours.
 */
export function applyPayment(observed, context, provider) {
  return commerceTransaction(async (session) => {
    const payment = observed.providerOrderId && await Payment.findOne({ provider: provider.id, providerAccount: provider.mode, providerOrderId: observed.providerOrderId }).session(session);
    if (!payment) return { matched: false };
    const { attempt, news } = await saveAttempt(payment, observed, context.source === "verification" ? "checkout" : context.source, session);
    if (!attempt) return { matched: false };
    if (!news) return { matched: true, changed: false, payment: payment.id };

    const from = payment.status, entry = { providerPaymentId: observed.providerPaymentId, source: context.source, actor: context.actor, requestId: context.requestId };
    let outcome = observed.status;
    await attempt.save({ session });
    if (observed.status === "captured") {
      outcome = await applyCapture(payment, attempt, context, session);
    } else if (!payment.capturedMinor) {
      if (observed.status === "authorized" && moveStatus(payment, "authorized")) {
        await recordPaymentEvent(session, payment, { ...entry, type: "PAYMENT_AUTHORIZED", from });
      } else if (observed.status === "failed") {
        payment.lastFailure = { code: observed.errorReason ?? observed.errorCode ?? "FAILED", message: failureText, at: new Date() };
        if (from === "pending_payment") moveStatus(payment, "failed");
        await recordPaymentEvent(session, payment, { ...entry, type: "PAYMENT_FAILED", from });
      } else if (observed.status === "refunded" && from === "authorized") {
        // The provider gave back money that was never captured.
        moveStatus(payment, "failed");
        await recordPaymentEvent(session, payment, { ...entry, type: "AUTHORIZATION_REVERSED", from });
      }
    }
    await refreshAttention(session, payment, { ...(outcome === "late" && { hint: "LATE_CAPTURE" }) });
    await payment.save({ session });
    // Anything that is not finished is looked at again.
    if (outcome !== "confirmed") await scheduleCheck("payment", payment._id, { delaySeconds: outcome === "authorized" ? 60 : 300, session });
    return { matched: true, changed: true, payment: payment.id, outcome };
  });
}
