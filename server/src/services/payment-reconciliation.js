import { randomUUID } from "node:crypto";
import { Order, Payment, PaymentAttempt, PaymentJob, WebhookEvent } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { applyPayment } from "./payment-finalization.js";
import { refreshAttention } from "./payment-records.js";
import { processWebhook } from "./payment-webhooks.js";
import { applyRefund, checkRefund } from "./refunds.js";

/*
 * Asks the gateway what really happened, for payments and refunds that are not settled: a closed browser,
 * a lost webhook, or a call without an answer. The jobs live in the database, so a restart loses none.
 * Giving up never changes what a payment is: it only asks a person to look.
 */

const hour = 3_600_000;
/** Money can still arrive this long after an order was closed, so it is watched that long. */
const lateWindow = 5 * 24 * hour;
export const maxAttempts = 16;
// Captured tries are applied first, so that a paid order is never marked as failed on the way.
const rank = { captured: 0, authorized: 1, refunded: 2, failed: 3, created: 4 };

/** Reads one online payment from the gateway and applies it. True when nothing is left to watch. */
export async function reconcilePayment(paymentId, provider, context = { source: "reconciliation" }) {
  let payment = await Payment.findById(paymentId).lean();
  if (!payment || payment.method !== "online") return true;
  if (!provider || provider.mode !== payment.providerAccount) {
    throw new AppError(503, "PAYMENT_CONFIGURATION_INVALID", "The payment gateway of this payment is not set up, so it cannot be checked now.");
  }
  const local = await Order.findById(payment.order).select("status cancelledAt").lean();
  if (!payment.providerOrderId) {
    const found = (await provider.findOrders(payment.operation.reference))
      .find((remote) => remote.amountMinor === payment.amountMinor && remote.currency === payment.currency);
    // Nothing at the gateway: a closed order has nothing to watch, an open one is created by the next try.
    if (!found) return local.status === "cancelled";
    await Payment.updateOne({ _id: payment._id, providerOrderId: { $exists: false } }, { $set: { providerOrderId: found.id, "operation.state": "succeeded" } });
    payment = await Payment.findById(paymentId).lean();
  }
  const observed = (await provider.orderPayments(payment.providerOrderId)).sort((left, right) => rank[left.status] - rank[right.status] || left.createdAt - right.createdAt);
  for (const attempt of observed) {
    if (attempt.status !== "created") await applyPayment({ ...attempt, providerOrderId: payment.providerOrderId }, context, provider);
  }
  const captured = await PaymentAttempt.find({ payment: payment._id, status: "captured" }).select("providerPaymentId").lean();
  for (const { providerPaymentId } of captured) {
    for (const refund of await provider.paymentRefunds(providerPaymentId)) await applyRefund(refund, context, provider);
  }
  const current = await Payment.findById(paymentId).lean();
  if (current.refundPendingMinor > 0) return false;
  if (current.capturedMinor) return true;
  if (observed.some(({ status }) => status === "authorized")) return false;
  const closed = (await Order.findById(current.order).select("status cancelledAt").lean());
  return closed.status === "cancelled" && Date.now() - closed.cancelledAt > lateWindow;
}

/** An administrator asked. It also settles the flags that only a person may clear. */
export async function reconcileNow(paymentId, provider, context) {
  const settled = await reconcilePayment(paymentId, provider, context);
  const payment = await Payment.findById(paymentId);
  await refreshAttention(null, payment, { resolved: true });
  if (payment.isModified()) await payment.save();
  return settled;
}

/** 1, 2, 4 minutes and so on, up to a day, spread a little so that many jobs do not run at one moment. */
export const backoffMs = (attempts, random = Math.random()) => Math.min(24 * hour, 60_000 * 2 ** (attempts - 1)) * (0.8 + random * 0.4);

async function claimJob() {
  const now = new Date(), leaseId = randomUUID();
  return PaymentJob.findOneAndUpdate(
    { status: "due", nextRunAt: { $lte: now }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: null }, { leaseUntil: { $lte: now } }] },
    { $set: { leaseId, leaseUntil: new Date(+now + 120_000) }, $inc: { attempts: 1 } },
    { sort: { nextRunAt: 1, _id: 1 }, returnDocument: "after" },
  ).lean();
}

async function giveUp(job) {
  if (job.kind !== "payment") return;
  const payment = await Payment.findById(job.target);
  if (!payment || payment.exception?.code) return;
  payment.exception = { code: "CHECKS_EXHAUSTED", message: "Automatic checks gave up. Reconcile this payment by hand.", at: new Date() };
  await payment.save();
}

/** Runs the checks that are due, and the webhooks that could not be processed when they arrived. */
export async function runPaymentJobs({ config, provider, logger, limit = 20 }) {
  if (!provider) return 0;
  const waiting = await WebhookEvent.find({ status: { $in: ["received", "failed"] }, availableAt: { $lte: new Date() } }).sort({ availableAt: 1 }).limit(limit).select("_id").lean();
  for (const { _id } of waiting) await processWebhook(_id, provider, logger, config);

  let ran = 0;
  for (; ran < limit; ran += 1) {
    const job = await claimJob();
    if (!job) break;
    let settled = false, lastError;
    try {
      settled = job.kind === "refund" ? await checkRefund(job.target, provider) : await reconcilePayment(job.target, provider);
    } catch (error) {
      lastError = error.code ?? error.name;
      logger?.warn({ job: job.kind, errorType: error.name, code: error.code }, "Payment check will be retried");
    }
    const exhausted = !settled && job.attempts >= maxAttempts;
    // A booking made while this ran has cleared the lease. Its fresh run stays.
    const updated = await PaymentJob.updateOne({ _id: job._id, leaseId: job.leaseId, attempts: job.attempts }, {
      $set: { status: settled ? "done" : exhausted ? "exhausted" : "due", nextRunAt: new Date(Date.now() + backoffMs(job.attempts)), ...(lastError && { lastError }) },
      $unset: { leaseId: 1, leaseUntil: 1, ...(!lastError && { lastError: 1 }) },
    });
    if (!updated.modifiedCount) await PaymentJob.updateOne({ _id: job._id, leaseId: job.leaseId }, { $unset: { leaseId: 1, leaseUntil: 1 } });
    else if (exhausted) await giveUp(job);
  }
  return ran;
}

export function startPaymentJobs({ config, provider, logger, seconds }) {
  let active;
  const run = () => {
    active ??= runPaymentJobs({ config, provider, logger })
      .catch((error) => logger.error({ errorType: error.name }, "Payment background work failed"))
      .finally(() => { active = undefined; });
  };
  const timer = setInterval(run, seconds * 1000).unref();
  run();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
