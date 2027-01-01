import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { Payment, PaymentAttempt, Refund } from "../models/index.js";
import { paidStatuses } from "../utils/payment-fields.js";
import { AppError } from "../utils/app-error.js";
import { recordAudit } from "./audit.js";
import { scheduleCheck } from "./payment-jobs.js";
import { moveStatus, recordPaymentEvent, refreshAttention, refundable, settledStatus } from "./payment-records.js";
import { ProviderError } from "./razorpay-provider.js";
import { fingerprintOf, requireSameRequest } from "./stock-ledger.js";

/*
 * Returning money. The amount is set aside on the payment in the same transaction that records the
 * refund, so that two refunds can never pass the captured amount together. The gateway is called after
 * that, outside the transaction. A refund counts as done only when the gateway says it is processed.
 */

const leaseMs = 30_000;
/** Which state a refund may move to. `processed` and `failed` are final. */
const transitions = {
  requested: ["pending", "processed", "failed", "reconciliation_required"],
  pending: ["processed", "failed", "reconciliation_required"],
  reconciliation_required: ["pending", "processed", "failed"],
  processed: [],
  failed: [],
};

export const refundReference = () => `rf_${randomUUID().replaceAll("-", "")}`;

const note = (refund, status, source, actor, text) => refund.history.push({ status, at: new Date(), source, actor, note: text });

/** The record that carries the counters: the payment, or the extra charge that the refund returns. */
async function holderOf(refund, payment, session) {
  return refund.attempt ? PaymentAttempt.findById(refund.attempt).session(session) : payment;
}

/** Moves a refund and the counters that belong to it. Saves all three. */
async function settle(session, refund, status, { source, actor, providerRefundId, failureCode, requestId } = {}) {
  const payment = await Payment.findById(refund.payment).session(session);
  const holder = await holderOf(refund, payment, session);
  const from = payment.status, before = refund.status;
  if (providerRefundId && !refund.providerRefundId) refund.providerRefundId = providerRefundId;
  if (status !== before && transitions[before].includes(status)) {
    refund.status = status;
    note(refund, status, source, actor, failureCode);
    if (status === "processed") {
      holder.refundPendingMinor -= refund.amountMinor;
      holder.refundedMinor += refund.amountMinor;
      refund.processedAt = new Date();
      if (!refund.attempt) payment.refundDueMinor = Math.max(0, payment.refundDueMinor - refund.amountMinor);
    } else if (status === "failed") {
      holder.refundPendingMinor -= refund.amountMinor;
      refund.failureCode = failureCode;
    }
    if (refund.attempt) await holder.save({ session });
    else moveStatus(payment, settledStatus(payment));
    await refund.save({ session });
    await recordPaymentEvent(session, payment, {
      type: `REFUND_${status.toUpperCase()}`, from, amountMinor: refund.amountMinor, source, actor, providerRefundId: refund.providerRefundId, requestId,
    });
    if (status === "processed" || status === "failed") {
      await recordAudit(session, { actor, service: "payments", requestId }, { resourceType: "REFUND", action: status.toUpperCase(), resource: refund._id, label: refund.reference });
    }
  } else if (refund.isModified()) await refund.save({ session });
  await refreshAttention(session, payment);
  if (payment.isModified()) await payment.save({ session });
  return { refund, payment };
}

/**
 * Applies what the provider says about a refund. A refund that was made outside FOODBOX, for example in
 * the provider's dashboard, gets a record here so that the totals stay true.
 */
export function applyRefund(observed, context, provider) {
  return commerceTransaction(async (session) => {
    const known = [{ providerRefundId: observed.providerRefundId }, ...(observed.reference ? [{ reference: observed.reference }] : [])];
    let refund = await Refund.findOne({ $or: known }).session(session);
    if (refund && observed.providerPaymentId && refund.providerPaymentId !== observed.providerPaymentId) return { matched: false };
    if (!refund) {
      const scope = { provider: provider.id, providerAccount: provider.mode, providerPaymentId: observed.providerPaymentId };
      const attempt = await PaymentAttempt.findOne({ ...scope, status: "captured" }).session(session);
      const payment = attempt ? await Payment.findById(attempt.payment).session(session) : null;
      if (!payment) return { matched: false };
      const holder = attempt.extra ? attempt : payment;
      const captured = attempt.extra ? attempt.amountMinor : payment.capturedMinor;
      if (observed.status === "failed") return { matched: true };
      if (observed.amountMinor > refundable(captured, holder)) {
        await refreshAttention(session, payment, { hint: "REFUND_MISMATCH" });
        await payment.save({ session });
        return { matched: true };
      }
      holder.refundPendingMinor += observed.amountMinor;
      if (attempt.extra) await attempt.save({ session });
      else await payment.save({ session });
      refund = new Refund({
        payment: payment._id, order: payment.order, ...(attempt.extra && { attempt: attempt._id }), reference: observed.reference ?? refundReference(),
        channel: "gateway", source: "gateway", amountMinor: observed.amountMinor, reason: "Refunded outside FOODBOX, at the payment provider.",
        providerPaymentId: observed.providerPaymentId, providerRefundId: observed.providerRefundId, status: "pending",
        history: [{ status: "pending", at: new Date(), source: context.source }],
      });
      await refund.save({ session });
      if (!attempt.extra) {
        moveStatus(payment, settledStatus(payment));
        await payment.save({ session });
      }
    }
    const result = await settle(session, refund, observed.status, { ...context, providerRefundId: observed.providerRefundId });
    return { matched: true, refund: result.refund };
  });
}

const open = ["requested", "reconciliation_required"];

/**
 * Asks the gateway to carry out a recorded refund. Only one caller at a time holds it, and a second try
 * first looks for the refund that the first one may have made.
 */
export async function sendRefund(refundId, provider, context = { source: "system" }) {
  if (!provider) return false;
  const now = new Date(), leaseId = randomUUID();
  const claimed = await Refund.findOneAndUpdate(
    { _id: refundId, status: { $in: open }, providerRefundId: { $exists: false }, $or: [{ "operation.leaseUntil": { $exists: false } }, { "operation.leaseUntil": null }, { "operation.leaseUntil": { $lte: now } }] },
    { $set: { "operation.leaseId": leaseId, "operation.leaseUntil": new Date(+now + leaseMs) }, $inc: { "operation.attempts": 1 } },
    { returnDocument: "before" },
  ).lean();
  if (!claimed) return false;
  const release = (set = {}) => Refund.updateOne({ _id: refundId, "operation.leaseId": leaseId }, { $set: set, $unset: { "operation.leaseId": 1, "operation.leaseUntil": 1 } });
  try {
    let observed = claimed.operation?.attempts
      ? (await provider.paymentRefunds(claimed.providerPaymentId)).find(({ reference }) => reference === claimed.reference)
      : undefined;
    observed ??= await provider.createRefund({ providerPaymentId: claimed.providerPaymentId, amountMinor: claimed.amountMinor, reference: claimed.reference });
    // "Processed" in the answer to the request is confirmed by reading the refund itself.
    if (observed.status === "processed") {
      observed = await provider.fetchRefund(observed.providerRefundId).catch(() => ({ ...observed, status: "pending" }));
    }
    await release();
    await applyRefund({ ...observed, reference: claimed.reference }, context, provider);
    if (observed.status === "pending") await scheduleCheck("refund", claimed._id, { delaySeconds: 120 });
    return true;
  } catch (error) {
    if (!(error instanceof ProviderError)) {
      await release();
      throw error;
    }
    await release({ "operation.lastError": error.code });
    await commerceTransaction(async (session) => {
      const refund = await Refund.findById(refundId).session(session);
      // A refusal of the first request means that nothing was refunded. Later refusals can have other reasons.
      const refused = error.outcome === "rejected" && !claimed.operation?.attempts;
      await settle(session, refund, refused ? "failed" : "reconciliation_required", { ...context, failureCode: error.code });
    });
    await scheduleCheck("refund", claimed._id, { delaySeconds: 60 });
    return false;
  }
}

/** Looks at one unfinished refund. True when nothing is left to do. */
export async function checkRefund(refundId, provider, context = { source: "reconciliation" }) {
  const refund = await Refund.findById(refundId).lean();
  if (!refund || ["processed", "failed"].includes(refund.status)) return true;
  if (refund.providerRefundId) {
    await applyRefund(await provider.fetchRefund(refund.providerRefundId), context, provider);
  } else await sendRefund(refundId, provider, context);
  return Boolean(await Refund.exists({ _id: refundId, status: { $in: ["processed", "failed"] } }));
}

/**
 * Records a refund that an administrator asked for, and sends it to the gateway. Cash has no gateway:
 * its refund is a record of money that staff already returned, with a reference that proves it.
 */
export async function requestRefund(paymentId, { amountMinor, reason, attemptId, offlineReference }, context, provider) {
  const fingerprint = fingerprintOf(["REFUND", paymentId, amountMinor, reason, attemptId ?? null, offlineReference ?? null]);
  const previous = async (session = null) => {
    const found = await Refund.findOne({ requestedBy: context.actor, key: context.key }).session(session);
    if (found) requireSameRequest(found, fingerprint);
    return found;
  };
  const attempt = () => commerceTransaction(async (session) => {
    const done = await previous(session);
    if (done) return { refund: done, created: false };
    const payment = await Payment.findById(paymentId).session(session);
    if (!payment) throw new AppError(404, "NOT_FOUND", "This payment was not found.");
    const extra = attemptId ? await PaymentAttempt.findOne({ _id: attemptId, payment: payment._id, extra: true, status: "captured" }).session(session) : null;
    if (attemptId && !extra) throw new AppError(409, "REFUND_NOT_ALLOWED", "That charge is not an extra charge of this payment.");
    const captured = extra ? extra.amountMinor : payment.capturedMinor;
    if (!captured || (!extra && ![...paidStatuses, "refunded"].includes(payment.status))) {
      throw new AppError(409, "PAYMENT_NOT_CAPTURED", "No money was received for this payment, so there is nothing to return.");
    }
    const offline = payment.method !== "online";
    if (offline && !offlineReference) {
      throw new AppError(422, "VALIDATION_ERROR", "Some fields are not valid.", [{ field: "offlineReference", message: "Give the reference of the money that you returned." }]);
    }
    if (!offline && offlineReference) throw new AppError(409, "REFUND_NOT_ALLOWED", "An online payment is refunded through the payment gateway only.");
    if (!offline && (!provider || provider.mode !== payment.providerAccount)) {
      throw new AppError(503, "PAYMENT_CONFIGURATION_INVALID", "The payment gateway of this payment is not set up, so it cannot be refunded now.");
    }
    const holder = extra ?? payment, left = refundable(captured, holder);
    if (amountMinor > left) {
      if (!left && holder.refundPendingMinor) throw new AppError(409, "REFUND_ALREADY_REQUESTED", "A refund of the whole remaining amount is already on its way.");
      throw new AppError(409, "REFUND_AMOUNT_EXCEEDED", `At most ₹${(left / 100).toFixed(2)} can still be refunded for this charge.`);
    }
    const refund = new Refund({
      _id: new Types.ObjectId(), payment: payment._id, order: payment.order, ...(extra && { attempt: extra._id }), reference: refundReference(),
      key: context.key, fingerprint, channel: offline ? "offline" : "gateway", source: "admin", amountMinor, reason,
      requestedBy: context.actor, authorizedBy: context.actor, providerPaymentId: extra?.providerPaymentId ?? payment.providerPaymentId,
      ...(offlineReference && { offlineReference }), status: "requested",
      history: [{ status: "requested", at: new Date(), source: "admin", actor: context.actor }],
    });
    const from = payment.status;
    holder.refundPendingMinor += amountMinor;
    if (extra) await extra.save({ session });
    else moveStatus(payment, settledStatus(payment));
    // The payment is always written, so that two refunds made together are checked one after the other.
    payment.increment();
    await payment.save({ session });
    await refund.save({ session });
    await recordPaymentEvent(session, payment, { type: "REFUND_REQUESTED", from, amountMinor, source: "admin", actor: context.actor, note: reason, requestId: context.requestId });
    await recordAudit(session, { actor: context.actor, requestId: context.requestId, operationId: context.key }, { resourceType: "REFUND", action: "REQUESTED", resource: refund._id, label: refund.reference });
    if (offline) await settle(session, refund, "processed", { source: "admin", actor: context.actor, requestId: context.requestId });
    else await scheduleCheck("refund", refund._id, { delaySeconds: 60, session });
    return { refund, created: true };
  });
  const result = await attempt().catch((error) => {
    // The same request arrived twice at once. The second run finds what the first one saved.
    if (error.code === 11000 && error.keyPattern?.key) return attempt();
    throw error;
  });
  if (result.refund.channel === "gateway" && result.refund.status === "requested") await sendRefund(result.refund._id, provider, { source: "admin", actor: context.actor, requestId: context.requestId });
  return { ...result, refund: await Refund.findById(result.refund._id).lean() };
}
