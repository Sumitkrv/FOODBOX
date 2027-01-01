import { CheckoutSession, CodCollection, Order, Payment, PaymentAttempt, PaymentEvent, PaymentJob, Refund, Subscription, User } from "../models/index.js";
import { openRefundStatuses, uncollected } from "../utils/payment-fields.js";
import { AppError } from "../utils/app-error.js";
import { dayEnd, dayStart } from "../utils/india-time.js";
import { refundable } from "./payment-records.js";

/* Everything here only reads. Customers see their own order's money, without gateway identifiers. */

/** Enough of a gateway reference to quote in a support call. */
export const masked = (reference) => reference && `••••${reference.slice(-6)}`;

/** The part of a payment that order lists and order pages show. */
export function paymentView(payment) {
  if (!payment) return null;
  const { status, method, amountMinor, capturedMinor, refundedMinor, refundPendingMinor, refundDueMinor, capturedAt } = payment;
  return { status, method, amountMinor, capturedMinor, refundedMinor, refundPendingMinor: refundPendingMinor ?? 0, refundDueMinor: refundDueMinor ?? 0, capturedAt };
}

/** Which document an order has now. An order summary is never called a receipt, and neither is a tax invoice. */
export function availableDocument(order, payment) {
  if (payment?.capturedMinor > 0) return "payment_receipt";
  if (payment?.method === "cod" && uncollected.includes(payment.status) && order.status !== "cancelled") return "order_summary";
  return null;
}

export const documentLabels = Object.freeze({ payment_receipt: "Payment receipt", order_summary: "Order summary" });

function outstanding(order, payment) {
  if (order.status === "cancelled" || payment.capturedMinor) return 0;
  return payment.method === "cod" ? (uncollected.includes(payment.status) ? payment.amountMinor : 0) : order.status === "pending_payment" ? payment.amountMinor : 0;
}

const rupees = (minor) => `₹${(minor / 100).toFixed(2)}`;

/** One sentence that says what is true now, without promising what nobody knows. */
function message(order, payment) {
  const { method, status, exception } = payment, cancelled = order.status === "cancelled";
  if (exception?.code === "LATE_CAPTURE") return `We received your payment after the reserved time ran out, so this order was not confirmed. ${rupees(payment.refundDueMinor || payment.refundPendingMinor)} is due back to you.`;
  if (exception?.code === "EXTRA_CAPTURE") return "You were charged more than once for this order. The extra amount is due back to you.";
  if (exception?.code === "AMOUNT_MISMATCH") return "We received a payment that does not match this order. The shop has to check it. Do not pay again.";
  if (payment.refundPendingMinor > 0) return `A refund of ${rupees(payment.refundPendingMinor)} is being processed. Banks usually take a few working days.`;
  if (payment.refundDueMinor > 0) return `This paid order was cancelled. ${rupees(payment.refundDueMinor)} still has to be returned to you by the shop.`;
  if (status === "refunded") return `${rupees(payment.refundedMinor)} was refunded.`;
  if (status === "partially_refunded") return `${rupees(payment.refundedMinor)} of ${rupees(payment.capturedMinor)} was refunded.`;
  if (status === "captured") return "Payment received and verified.";
  if (status === "collected") return "Your cash payment was received.";
  if (method === "cod") return cancelled ? "This order was cancelled. No cash is due." : `Pay ${rupees(payment.amountMinor)} in cash when your order arrives.`;
  if (status === "authorized") return "Your bank approved the payment, but it is not confirmed yet. We are checking it. Do not pay again.";
  if (cancelled) return "No verified payment was received for this order. If money left your account, it is checked automatically.";
  if (status === "failed") return "The last payment attempt did not succeed. You can try again while your items are held.";
  return "Payment is not complete yet. The order is confirmed only after the payment is verified.";
}

async function retryOf(order, payment, canPayOnline) {
  if (!canPayOnline || order.status !== "pending_payment" || !["pending_payment", "failed"].includes(payment.status)) return null;
  const checkout = await CheckoutSession.findOne({ _id: order.checkoutSession, status: "HELD", expiresAt: { $gt: new Date() } }).select("fingerprint expiresAt subscription").lean();
  // A box with automatic payment is paid by the gateway. It is never offered for another payment.
  if (checkout?.subscription && await Subscription.exists({ _id: checkout.subscription, billingMode: "AUTO_RENEWAL" })) return null;
  return checkout && { checkoutSessionId: String(checkout._id), fingerprint: checkout.fingerprint, expiresAt: checkout.expiresAt };
}

/** The payment of one order, as its customer may see it. */
export async function paymentStatusView(orderId, config, provider) {
  const order = await Order.findById(orderId).lean();
  const payment = await Payment.findOne({ order: orderId }).sort({ attemptNumber: -1 }).lean();
  if (!payment) throw new AppError(404, "NOT_FOUND", "This order has no payment record.");
  const attempts = await PaymentAttempt.find({ payment: payment._id }).sort({ createdAt: 1 }).lean();
  const refunds = await Refund.find({ payment: payment._id }).sort({ createdAt: 1 }).lean();
  const retry = await retryOf(order, payment, config.payments.onlineEnabled && Boolean(provider));
  const kind = availableDocument(order, payment);
  return {
    orderNumber: order.orderNumber, orderStatus: order.status, ...paymentView(payment), totalMinor: order.pricing.totalMinor,
    outstandingMinor: outstanding(order, payment), message: message(order, payment),
    ...(payment.instrument && { instrument: payment.instrument }), ...(payment.providerPaymentId && { reference: masked(payment.providerPaymentId) }),
    attempts: attempts.map((attempt) => ({ status: attempt.status, ...(attempt.instrument && { instrument: attempt.instrument }), at: attempt.createdAt })),
    refunds: refunds.map(({ amountMinor, status, channel, createdAt, processedAt }) => ({
      amountMinor, status: status === "reconciliation_required" ? "pending" : status, channel, at: createdAt, ...(processedAt && { processedAt }),
    })),
    canRetry: Boolean(retry), ...(retry && { retry }), ...(kind && { document: { kind, label: documentLabels[kind] } }),
  };
}

/* ---------- Administration ---------- */

const row = (payment, order) => ({
  id: String(payment._id), orderNumber: order?.orderNumber, orderStatus: order?.status, ...paymentView(payment),
  ...(payment.instrument && { instrument: payment.instrument }), ...(payment.providerOrderId && { providerOrderId: payment.providerOrderId }),
  ...(payment.providerPaymentId && { providerPaymentId: payment.providerPaymentId }),
  ...(payment.exception?.code && { exception: { code: payment.exception.code, message: payment.exception.message, at: payment.exception.at } }),
  createdAt: payment.createdAt,
});

async function search(q) {
  if (/^pay_/i.test(q)) {
    const attempts = await PaymentAttempt.find({ providerPaymentId: q }).select("payment").limit(5).lean();
    return { $or: [{ providerPaymentId: q }, { _id: { $in: attempts.map(({ payment }) => payment) } }] };
  }
  if (/^order_/i.test(q)) return { providerOrderId: q };
  if (/^(rfnd|rf)_/i.test(q)) {
    const refunds = await Refund.find({ $or: [{ providerRefundId: q }, { reference: q }] }).select("payment").limit(5).lean();
    return { _id: { $in: refunds.map(({ payment }) => payment) } };
  }
  const number = q.toUpperCase().replace(/^FBX-/, "");
  if (!/^[A-F0-9]{4,32}$/.test(number)) return { _id: null };
  const orders = await Order.find({ orderNumber: { $regex: `^FBX-${number}` } }).select("_id").limit(100).lean();
  return { order: { $in: orders.map(({ _id }) => _id) } };
}

const createdIn = (from, to) => (from || to) && { createdAt: { ...(from && { $gte: dayStart(from) }), ...(to && { $lt: dayEnd(to) }) } };
/** Cash rows from before Phase 9 say `pending`. */
const statusFilter = (status) => uncollected.includes(status) ? { $in: uncollected } : status;

export async function listPayments({ page, limit, q, method, status, from, to, attention }) {
  const filter = {
    ...(method && { method }), ...(status && { status: statusFilter(status) }), ...createdIn(from, to),
    ...(attention === "true" && { "exception.at": { $exists: true } }), ...(q && await search(q)),
  };
  const rows = await Payment.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit + 1).lean();
  const data = rows.slice(0, limit);
  const orders = new Map((await Order.find({ _id: { $in: data.map(({ order }) => order) } }).select("orderNumber status").lean()).map((order) => [String(order._id), order]));
  return { data: data.map((payment) => row(payment, orders.get(String(payment.order)))), meta: { page, hasMore: rows.length > limit } };
}

export const refundView = (refund, names = new Map()) => ({
  id: String(refund._id), reference: refund.reference, amountMinor: refund.amountMinor, status: refund.status, channel: refund.channel, source: refund.source, reason: refund.reason,
  ...(refund.providerRefundId && { providerRefundId: refund.providerRefundId }), ...(refund.offlineReference && { offlineReference: refund.offlineReference }),
  ...(refund.failureCode && { failureCode: refund.failureCode }), ...(refund.requestedBy && { requestedBy: names.get(String(refund.requestedBy)) ?? "Unavailable" }),
  ...(refund.attempt && { extraCharge: true }), createdAt: refund.createdAt, ...(refund.processedAt && { processedAt: refund.processedAt }),
});

const namesOf = async (ids) => new Map((await User.find({ _id: { $in: ids.filter(Boolean) } }).select("name").lean()).map(({ _id, name }) => [String(_id), name]));

export async function listRefunds(paymentId) {
  if (!await Payment.exists({ _id: paymentId })) throw new AppError(404, "NOT_FOUND", "This payment was not found.");
  const refunds = await Refund.find({ payment: paymentId }).sort({ createdAt: 1 }).lean();
  const names = await namesOf(refunds.map(({ requestedBy }) => requestedBy));
  return refunds.map((refund) => refundView(refund, names));
}

export async function paymentDetails(paymentId, provider) {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment) throw new AppError(404, "NOT_FOUND", "This payment was not found.");
  const order = await Order.findById(payment.order).select("orderNumber status user createdAt").lean();
  const attempts = await PaymentAttempt.find({ payment: payment._id }).sort({ createdAt: 1 }).lean();
  const refunds = await Refund.find({ payment: payment._id }).sort({ createdAt: 1 }).lean();
  const events = await PaymentEvent.find({ payment: payment._id }).sort({ sequence: 1 }).lean();
  const collection = await CodCollection.findOne({ payment: payment._id }).lean();
  const job = await PaymentJob.findOne({ key: `payment:${payment._id}` }).lean();
  const customer = await User.findById(order.user).select("name email").lean();
  const names = await namesOf([...refunds.map(({ requestedBy }) => requestedBy), ...events.map(({ actor }) => actor), collection?.collectedBy]);
  const gateway = payment.method === "online" && Boolean(provider) && provider.mode === payment.providerAccount;
  const left = refundable(payment.capturedMinor, payment);
  return {
    ...row(payment, order), ...(payment.providerAccount && { mode: payment.providerAccount }),
    customer: customer && { _id: customer._id, name: customer.name, email: customer.email },
    attempts: attempts.map((attempt) => ({
      id: String(attempt._id), providerPaymentId: attempt.providerPaymentId, status: attempt.status, amountMinor: attempt.amountMinor, at: attempt.createdAt,
      ...(attempt.instrument && { instrument: attempt.instrument }), ...(attempt.errorReason && { errorReason: attempt.errorReason }), ...(attempt.capturedAt && { capturedAt: attempt.capturedAt }),
      ...(attempt.extra && { extra: true, refundableMinor: refundable(attempt.amountMinor, attempt) }),
    })),
    refunds: refunds.map((refund) => refundView(refund, names)),
    events: events.map(({ type, from, to, amountMinor, source, note, actor, createdAt }) => ({
      type, ...(from && { from }), to, ...(amountMinor !== undefined && { amountMinor }), source, ...(note && { note }), ...(actor && { actor: names.get(String(actor)) ?? "Unavailable" }), at: createdAt,
    })),
    ...(collection && { collection: {
      amountMinor: collection.amountMinor, collectedBy: names.get(String(collection.collectedBy)) ?? "Unavailable", collectedAt: collection.collectedAt,
      ...(collection.reference && { reference: collection.reference }), ...(collection.note && { note: collection.note }),
    } }),
    ...(job && { check: { status: job.status, attempts: job.attempts, ...(job.status === "due" && { nextRunAt: job.nextRunAt }), ...(job.lastError && { lastError: job.lastError }) } }),
    refundableMinor: left, canReconcile: gateway,
    canRefund: left > 0 && (payment.method === "cod" || gateway),
  };
}

const sum = async (Model, match, field) => {
  const [result] = await Model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, count: { $sum: 1 } } }]);
  return { totalMinor: result?.total ?? 0, count: result?.count ?? 0 };
};

/**
 * Totals of the stored records. Collections are what was verified or received, not what a bank settled,
 * and no gateway fee is taken off. Extra charges and their refunds are left out of both sides.
 */
export async function paymentSummary({ from, to }) {
  const range = createdIn(from, to) || {};
  const online = await sum(Payment, { ...range, method: "online", capturedMinor: { $gt: 0 } }, "$capturedMinor");
  const cash = await sum(Payment, { ...range, method: "cod", capturedMinor: { $gt: 0 } }, "$capturedMinor");
  const owed = await sum(Payment, { ...range, method: "cod", status: { $in: uncollected } }, "$amountMinor");
  const processed = await sum(Refund, { ...range, status: "processed", attempt: { $exists: false } }, "$amountMinor");
  const pending = await sum(Refund, { ...range, status: { $in: openRefundStatuses } }, "$amountMinor");
  const waiting = await Payment.countDocuments({ ...range, method: "online", status: { $in: ["pending_payment", "authorized", "failed"] } });
  const lapsed = await Payment.countDocuments({ ...range, method: "online", capturedMinor: 0, status: "cancelled" });
  const failedAttempts = await PaymentAttempt.countDocuments({ ...range, status: "failed" });
  const attention = await Payment.countDocuments({ ...range, "exception.at": { $exists: true } });
  const finished = online.count + lapsed;
  return {
    online, cod: cash, codOutstanding: owed, refundsProcessed: processed, refundsPending: pending,
    netCollectedMinor: online.totalMinor + cash.totalMinor - processed.totalMinor,
    pendingPayments: waiting, failedAttempts, needsAttention: attention,
    // Online orders that reached an end: paid ones divided by paid and lapsed ones. Null without any.
    success: { paid: online.count, lapsed, ratePercent: finished ? Math.round(online.count / finished * 1000) / 10 : null },
  };
}
