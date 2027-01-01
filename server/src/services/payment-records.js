import { Order, PaymentAttempt, PaymentEvent, Refund } from "../models/index.js";
import { openRefundStatuses, paymentExceptions, paymentTransitions } from "../utils/payment-fields.js";

/*
 * Shared rules of the payment records. Everything here joins the caller's transaction, and nothing
 * calls the payment provider.
 */

export async function recordPaymentEvent(session, payment, { type, from, to = payment.status, ...entry }) {
  const sequence = await PaymentEvent.countDocuments({ payment: payment._id }).session(session) + 1;
  await PaymentEvent.create([{ payment: payment._id, order: payment.order, sequence, type, from, to, ...entry }], { session });
}

export const canMove = (payment, to) => payment.status === to || paymentTransitions[payment.status].includes(to);

/** Changes the financial state if that change is allowed. A late or repeated message changes nothing. */
export function moveStatus(payment, to) {
  if (payment.status === to || !canMove(payment, to)) return false;
  payment.status = to;
  return true;
}

/** The state that follows from what was captured and returned. */
export function settledStatus(payment) {
  if (payment.refundPendingMinor > 0) return "refund_pending";
  if (!payment.refundedMinor) return payment.method === "cod" ? "collected" : "captured";
  return payment.refundedMinor >= payment.capturedMinor ? "refunded" : "partially_refunded";
}

/** What can still be returned: processed and unfinished refunds never pass the captured amount together. */
export const refundable = (captured, holder) => Math.max(0, captured - holder.refundedMinor - holder.refundPendingMinor);

const sticky = ["CHECKS_EXHAUSTED", "REFUND_MISMATCH"];

/**
 * Says whether a person has to look at a payment, from the facts that are stored. `hint` names why money
 * is owed. It is called after every change of a payment, before the payment is saved.
 */
export async function refreshAttention(session, payment, { hint, resolved = false } = {}) {
  const current = payment.exception?.code;
  let code = null;
  if (payment.status === "reconciliation_required") code = "AMOUNT_MISMATCH";
  else if (payment.refundDueMinor > 0) code = hint ?? (["LATE_CAPTURE", "REFUND_DUE"].includes(current) ? current : "REFUND_DUE");
  else if (await Refund.exists({ payment: payment._id, status: "reconciliation_required" }).session(session)) code = "REFUND_UNCLEAR";
  else if (await PaymentAttempt.exists({ payment: payment._id, extra: true, status: "captured", $expr: { $lt: ["$refundedMinor", "$amountMinor"] } }).session(session)) code = "EXTRA_CAPTURE";
  else if (sticky.includes(current) && !resolved) code = current;
  if (hint === "REFUND_MISMATCH") code = hint;
  if (!code) payment.exception = undefined;
  else if (code !== current) payment.exception = { code, message: paymentExceptions[code], at: new Date() };
}

export const openRefunds = (payment, session) => Refund.countDocuments({ payment: payment._id, status: { $in: openRefundStatuses } }).session(session ?? null);

/** A cancelled order whose money arrived owes all of it back, less what is already on its way. */
export const amountOwed = (payment) => refundable(payment.capturedMinor, payment);

export const orderOf = (payment, session) => Order.findById(payment.order).session(session ?? null);
