import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { Address, CheckoutSession, Order, Payment, ProviderPlan, Subscription, SubscriptionCycle } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayAfter, dayOf } from "../utils/india-time.js";
import { chargeHoldHours, chargeLeadDays, cycleReasons, endedSubscriptions, openCycles, subscriptionTransitions } from "../utils/subscription-fields.js";
import { addressSnapshot } from "./addresses.js";
import { checkoutState } from "./checkout.js";
import { cycleSource } from "./cycle-basket.js";
import { cycleOrderFields, moveCycle, recordSubscriptionEvent } from "./cycle-records.js";
import { recordEvent } from "./order-records.js";
import { applyPayment } from "./payment-finalization.js";
import { openOrder } from "./payment-checkout.js";
import { recordPaymentEvent } from "./payment-records.js";
import { ProviderError } from "./razorpay-provider.js";
import { chargeMoment } from "./schedule.js";
import { fingerprintOf } from "./stock-ledger.js";
import { closeCycles, generateCycles, preferredSlot, prepareCycleCheckout, reviveCycles } from "./subscription-cycles.js";

/*
 * Automatic payment through the gateway's subscriptions. The gateway charges on its own schedule. FOODBOX
 * reads what it did and applies it through the one payment finalisation. It never charges anything itself,
 * never believes a browser or a message alone, and never calls the gateway inside a transaction.
 */

const leaseMs = 60_000, giveUpMs = 10 * 60_000, authorisationDays = 3, hour = 3_600_000;
const rhythm = { WEEKLY: { period: "weekly", interval: 1 }, FORTNIGHTLY: { period: "weekly", interval: 2 }, MONTHLY: { period: "monthly", interval: 1 } };
const system = { service: "subscriptions" };

export const providerUnavailable = () => new AppError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "We could not reach the payment service. Nothing was charged. Try again in a moment.");

const usable = (subscription, provider) => provider && subscription.provider?.name === provider.id && subscription.provider.account === provider.mode;

/** What the browser needs to open the gateway's authorisation page. All of it may be seen by the customer. */
export const launchInfo = (subscription, provider) => (subscription.status === "AWAITING_AUTHORIZATION" && subscription.provider?.subscriptionId && usable(subscription, provider)
  ? { provider: provider.id, mode: provider.mode, keyId: provider.publicKey, providerSubscriptionId: subscription.provider.subscriptionId }
  : undefined);

async function ensureProviderPlan(subscription, provider) {
  const filter = { provider: provider.id, account: provider.mode, ...rhythm[subscription.frequency], amountMinor: subscription.agreement.totalMinor, currency: "INR" };
  const existing = await ProviderPlan.findOne(filter).lean();
  if (existing) return existing.providerPlanId;
  const providerPlanId = await provider.createPlan({ ...filter, name: "FOODBOX meal box" });
  try {
    await ProviderPlan.create({ ...filter, providerPlanId });
    return providerPlanId;
  } catch (error) {
    if (error.code !== 11000) throw error;
    return (await ProviderPlan.findOne(filter).lean()).providerPlanId;
  }
}

/**
 * Creates the subscription at the gateway, once. After an answer that was lost it is looked up by its
 * reference before anything is sent again.
 */
export async function ensureProviderSubscription(id, provider) {
  const now = new Date(), leaseId = randomUUID();
  const claimed = await Subscription.findOneAndUpdate(
    { _id: id, billingMode: "AUTO_RENEWAL", status: "AWAITING_AUTHORIZATION", "provider.subscriptionId": { $exists: false }, $or: [{ "provider.leaseUntil": { $exists: false } }, { "provider.leaseUntil": null }, { "provider.leaseUntil": { $lte: now } }] },
    { $set: { "provider.leaseId": leaseId, "provider.leaseUntil": new Date(+now + leaseMs) }, $inc: { "provider.attempts": 1 } },
    { returnDocument: "before" },
  ).lean();
  if (!claimed || !usable(claimed, provider)) return;
  const filter = { _id: id, "provider.leaseId": leaseId }, release = { "provider.leaseId": 1, "provider.leaseUntil": 1 };
  try {
    const providerPlanId = await ensureProviderPlan(claimed, provider), { startAt, totalCount, attempts } = claimed.provider;
    let remote = attempts ? (await provider.findSubscriptions({ providerPlanId, from: new Date(+claimed.createdAt - 60_000), reference: claimed.reference }))[0] : undefined;
    if (!remote) {
      // Too late to authorise before the first charge. The job ends such a subscription.
      if (startAt <= new Date(Date.now() + 60_000)) return void await Subscription.updateOne(filter, { $unset: release });
      remote = await provider.createSubscription({
        providerPlanId, totalCount, startAt, reference: claimed.reference,
        expireBy: new Date(Math.min(+startAt, Date.now() + authorisationDays * 86_400_000)),
      });
    }
    await Subscription.updateOne(filter, {
      $set: { "provider.planId": providerPlanId, "provider.subscriptionId": remote.providerSubscriptionId, "provider.status": remote.status, ...(remote.shortUrl && { "provider.shortUrl": remote.shortUrl }) },
      $unset: { ...release, "provider.lastError": 1 },
    });
  } catch (error) {
    await Subscription.updateOne(filter, { $set: { "provider.lastError": error.code ?? error.name }, $unset: release });
    if (!(error instanceof ProviderError)) throw error;
  }
}

/* ---------- The state of the subscription ---------- */

const notice = (subscription, code, message) => { subscription.notice = { code, message, at: new Date() }; };

/** What the gateway says now, applied to the record inside one transaction. A late report cannot undo an end. */
async function applyState(subscription, remote, session) {
  if (endedSubscriptions.includes(subscription.status)) return;
  const from = subscription.status, pending = subscription.pending, now = new Date();
  subscription.set({ "provider.status": remote.status, "provider.chargeAt": remote.chargeAt, "provider.paidCount": remote.paidCount, ...(remote.shortUrl && { "provider.shortUrl": remote.shortUrl }) });
  const to = (status) => {
    if (!subscriptionTransitions[subscription.status].includes(status)) return false;
    subscription.status = status;
    return true;
  };
  const settled = () => { subscription.pending = undefined; };
  // A request of ours that the gateway has not carried out yet waits for a while, and is then given up.
  const waiting = pending && +now - +pending.requestedAt < giveUpMs;
  const giveUp = () => {
    to(pending.previousStatus);
    notice(subscription, "REQUEST_NOT_APPLIED", `The payment service did not ${pending.type.toLowerCase()} this subscription. Try again.`);
    if (pending.type === "CANCEL") subscription.cancellation = undefined;
    settled();
  };

  if (["cancelled", "expired"].includes(remote.status)) {
    subscription.cancellation ??= { source: "gateway", requestedAt: now };
    subscription.cancellation.effectiveAt = now;
    settled();
    to("CANCELLED");
    await closeCycles(subscription, "CANCELLED", system, session);
  } else if (remote.status === "completed") {
    settled();
    to("COMPLETED");
  } else if (remote.status === "paused") {
    if (pending && pending.type !== "PAUSE") {
      if (!waiting) giveUp();
      return;
    }
    settled();
    if (to("PAUSED")) {
      subscription.pausedAt = now;
      await closeCycles(subscription, "PAUSED", system, session);
    }
  } else if (["authenticated", "active", "pending", "halted"].includes(remote.status)) {
    if (pending && pending.type !== "RESUME") {
      if (!waiting) giveUp();
      return;
    }
    const failing = ["pending", "halted"].includes(remote.status);
    settled();
    if (to(failing ? "PAST_DUE" : "ACTIVE")) {
      subscription.activatedAt ??= now;
      subscription.pausedAt = undefined;
      if (["PAUSED", "PAUSE_REQUESTED"].includes(from)) await reviveCycles(subscription, ["PAUSED"], session, now);
    }
    if (remote.status === "pending") notice(subscription, "CHARGE_PENDING", "A charge did not succeed. Razorpay is trying again, so do not pay this box another way.");
    else if (remote.status === "halted") notice(subscription, "CHARGES_STOPPED", "Charges stopped after several failed tries. Update your payment method with Razorpay, or cancel.");
    else if (["CHARGE_PENDING", "CHARGES_STOPPED"].includes(subscription.notice?.code)) subscription.notice = undefined;
  }
  if (subscription.status !== from) {
    await recordSubscriptionEvent(session, subscription._id, { type: `STATUS_${subscription.status}`, source: "gateway" });
  }
}

/** Reads the subscription and its charges from the gateway and applies them. */
export async function syncSubscription(id, config, provider) {
  const current = await Subscription.findById(id);
  if (!current?.provider?.subscriptionId || !usable(current, provider)) return;
  const remote = await provider.fetchSubscription(current.provider.subscriptionId);
  if (remote.providerSubscriptionId !== current.provider.subscriptionId) throw new ProviderError("unknown", "SUBSCRIPTION_MISMATCH");
  await commerceTransaction(async (session) => {
    const subscription = await Subscription.findById(id).session(session);
    await applyState(subscription, remote, session);
    await subscription.save({ session });
  });
  if (["created", "expired"].includes(remote.status)) return;
  const invoices = (await provider.subscriptionInvoices(current.provider.subscriptionId))
    .filter((invoice) => invoice.providerSubscriptionId === current.provider.subscriptionId && invoice.providerPaymentId && invoice.providerOrderId)
    .sort((a, b) => +(a.billingStart ?? 0) - +(b.billingStart ?? 0));
  for (const invoice of invoices) await applyCharge(id, invoice, config, provider);
}

/** A verified message about a subscription. */
export async function reconcileByProvider(providerSubscriptionId, config, provider) {
  const subscription = await Subscription.findOne({ "provider.name": provider.id, "provider.account": provider.mode, "provider.subscriptionId": providerSubscriptionId }).select("_id").lean();
  if (!subscription) return { matched: false };
  await syncSubscription(subscription._id, config, provider);
  return { matched: true };
}

/* ---------- Charges ---------- */

/** The delivery that a charge pays for: the one it was recorded for, else the one its billing date leads to. */
async function chargedCycle(subscription, invoice) {
  const known = await SubscriptionCycle.findOne({ subscription: subscription._id, providerInvoiceId: invoice.providerInvoiceId });
  if (known) return known;
  const free = { subscription: subscription._id, providerInvoiceId: { $exists: false }, status: { $ne: "ORDER_CONFIRMED" } };
  if (invoice.billingStart) {
    const dated = await SubscriptionCycle.findOne({ ...free, date: dayAfter(dayOf(invoice.billingStart), chargeLeadDays) });
    if (dated) return dated;
  }
  return SubscriptionCycle.findOne({ ...free, date: { $gte: dayOf(new Date()) }, status: { $in: openCycles } }).sort({ date: 1 });
}

/** Holds the box that was just charged for. Returns the checkout, or the reason why there cannot be one. */
async function holdForCharge(subscription, cycle, invoice, config) {
  if (!cycle) return { reason: "No delivery is waiting for this charge." };
  if (["CANCEL_REQUESTED", "CANCELLED", "COMPLETED"].includes(subscription.status)) return { reason: "The subscription was cancelled before the charge arrived." };
  if (cycle.status === "SELECTION_REQUIRED") return { reason: cycleReasons.SELECTION_MISSED };
  if (cycle.date < dayOf(new Date())) return { reason: "The delivery date had passed before the charge arrived." };
  if (cycle.status === "SKIPPED") {
    moveCycle(cycle, "UPCOMING");
    await cycle.save();
  }
  try {
    const checkout = await prepareCycleCheckout(cycle.id, {
      key: `charge-${invoice.providerInvoiceId}-${Date.now()}`, requestFingerprint: fingerprintOf(["CHARGE", invoice.providerInvoiceId]),
      until: Date.now() + hour, context: system, charged: true,
    }, config);
    return { checkout };
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    return { reason: error.message };
  }
}

/**
 * Money that arrived for a box that cannot be sent is kept on a cancelled order, so that it appears with
 * everything that has to be returned. Nothing is reserved, and nothing is refunded automatically.
 */
async function openUnfulfilledOrder(session, subscription, cycle, invoice, provider, reason) {
  const address = await Address.findById(subscription.address).session(session);
  const { subtotalMinor, deliveryMinor, taxMinor, totalMinor, taxMode, includedTaxMinor } = subscription.agreement;
  const snapshot = cycle?.items.length && cycle.items.reduce((sum, item) => sum + item.lineAmountMinor, 0) === subtotalMinor ? cycle.items : subscription.baselineItems;
  const orderId = new Types.ObjectId(), now = new Date();
  const fields = cycle
    ? await cycleOrderFields({ subscription: subscription._id, cycle: cycle._id }, session)
    : { subscription: subscription._id, cycleKey: `extra:${invoice.providerInvoiceId}`.slice(0, 80) };
  const [order] = await Order.create([{
    _id: orderId, user: subscription.user, ...fields, idempotencyKey: `inv-${invoice.providerInvoiceId}`.slice(0, 128), paymentMethod: "online",
    address: addressSnapshot(address), items: snapshot.map((item) => item.toObject()),
    pricing: { currency: "INR", subtotalMinor, discountMinor: 0, deliveryMinor, taxMinor, totalMinor, taxMode, ...(Number.isInteger(includedTaxMinor) && { includedTaxMinor }) },
    status: "cancelled", cancelledAt: now, cancellation: { source: "system", reason: reason.slice(0, 300) },
  }], { session });
  const [payment] = await Payment.create([{
    order: order._id, attemptNumber: 1, provider: provider.id, providerAccount: provider.mode, providerOrderId: invoice.providerOrderId, method: "online",
    amountMinor: totalMinor, status: "pending_payment", operation: { reference: `fb_${order.orderNumber.slice(4)}`, state: "succeeded", attempts: 0 },
  }], { session });
  await recordEvent(order, { to: "cancelled", source: "system", note: reason.slice(0, 300) }, session);
  await recordPaymentEvent(session, payment, { type: "PAYMENT_STARTED", amountMinor: totalMinor, source: "system" });
}

/** Records what a charge did to its delivery when it could not become a confirmed order. */
async function flagCharge(subscriptionId, cycleId, invoice) {
  await commerceTransaction(async (session) => {
    const cycle = cycleId && await SubscriptionCycle.findById(cycleId).session(session);
    if (cycle && cycle.status !== "ORDER_CONFIRMED") {
      moveCycle(cycle, "RECONCILIATION_REQUIRED", "UNFULFILLABLE_PAYMENT");
      cycle.set({ providerInvoiceId: invoice.providerInvoiceId, providerPaymentId: invoice.providerPaymentId });
      await cycle.save({ session });
    }
    const subscription = await Subscription.findById(subscriptionId).session(session);
    notice(subscription, "CHARGE_TO_RETURN", "A charge arrived for a box that cannot be sent. The shop will return the money.");
    await subscription.save({ session });
    await recordSubscriptionEvent(session, subscriptionId, { type: "CHARGE_UNFULFILLABLE", cycle: cycleId, source: "gateway" });
  });
}

/**
 * Applies one charge of a subscription. The same charge can arrive any number of times, from a message,
 * the job, and the customer's return, and gives one order at most. It never creates a gateway order: the
 * gateway made one when it charged.
 */
export async function applyCharge(subscriptionId, invoice, config, provider) {
  const key = { provider: provider.id, providerAccount: provider.mode, providerOrderId: invoice.providerOrderId };
  const recorded = await Payment.findOne(key).select("status capturedMinor").lean();
  if (recorded?.capturedMinor) return;
  const observed = await provider.fetchPayment(invoice.providerPaymentId);
  if (observed.providerPaymentId !== invoice.providerPaymentId || observed.providerOrderId !== invoice.providerOrderId) throw new ProviderError("unknown", "CHARGE_MISMATCH");
  if (recorded) return void await applyPayment(observed, { source: "reconciliation" }, provider);

  const now = new Date();
  const subscription = await Subscription.findOneAndUpdate(
    { _id: subscriptionId, $or: [{ billingLease: { $exists: false } }, { billingLease: null }, { billingLease: { $lte: now } }] },
    { $set: { billingLease: new Date(+now + leaseMs) } }, { returnDocument: "after" },
  );
  // Another worker is applying a charge of this subscription. The job comes back to it.
  if (!subscription) return;
  try {
    if (await Payment.exists(key)) return void await applyPayment(observed, { source: "reconciliation" }, provider);
    await generateCycles(subscription, config, now);
    const cycle = await chargedCycle(subscription, invoice);
    if (observed.status !== "captured") {
      if (observed.status === "failed" && cycle && ["UPCOMING", "LOCKED", "AWAITING_PAYMENT"].includes(cycle.status) && !cycle.checkoutSession) {
        moveCycle(cycle, "FAILED", "CHARGE_FAILED");
        await cycle.save();
      }
      return;
    }
    const expected = observed.amountMinor === subscription.agreement.totalMinor && observed.currency === "INR";
    const held = expected ? await holdForCharge(subscription, cycle, invoice, config) : { reason: "The amount of the charge does not match the agreement." };
    await commerceTransaction(async (session) => {
      if (await Payment.exists(key).session(session)) return;
      const current = await Subscription.findById(subscriptionId).session(session);
      const checkout = held.checkout && await CheckoutSession.findById(held.checkout._id).session(session);
      if (checkout?.status === "HELD" && !checkout.paymentStartedAt) {
        await openOrder(session, checkout, { key: `inv-${invoice.providerInvoiceId}`.slice(0, 128), provider, providerOrderId: invoice.providerOrderId, source: "system" });
        await SubscriptionCycle.updateOne({ _id: checkout.cycle }, { $set: { providerInvoiceId: invoice.providerInvoiceId, providerPaymentId: invoice.providerPaymentId } }, { session });
      } else {
        const stored = cycle && await SubscriptionCycle.findById(cycle._id).session(session);
        await openUnfulfilledOrder(session, current, stored, invoice, provider, held.reason ?? "The box was no longer held when the charge arrived.");
      }
    });
    const applied = await applyPayment(observed, { source: "reconciliation" }, provider);
    if (applied.outcome && applied.outcome !== "confirmed") await flagCharge(subscriptionId, cycle?._id, invoice);
  } finally {
    await Subscription.updateOne({ _id: subscriptionId }, { $unset: { billingLease: 1 } });
  }
}

/* ---------- Requests to the gateway ---------- */

const actions = { PAUSE: "pauseSubscription", RESUME: "resumeSubscription", CANCEL: "cancelSubscription" };

/**
 * Sends a request that was recorded as pending, then reads what happened. A refusal gives the request up at
 * once. An unknown result stays pending until the gateway's state shows it, or the job gives up.
 */
export async function sendRequest(subscriptionId, config, provider) {
  const subscription = await Subscription.findById(subscriptionId);
  if (!subscription?.pending || !usable(subscription, provider)) return;
  const { type } = subscription.pending;
  try {
    await provider[actions[type]](subscription.provider.subscriptionId);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.outcome === "rejected") {
      await commerceTransaction(async (session) => {
        const current = await Subscription.findById(subscriptionId).session(session);
        if (current.pending?.type !== type) return;
        if (subscriptionTransitions[current.status].includes(current.pending.previousStatus)) current.status = current.pending.previousStatus;
        current.pending = undefined;
        if (type === "CANCEL") current.cancellation = undefined;
        await current.save({ session });
      });
      await syncSubscription(subscriptionId, config, provider).catch(() => {});
      throw new AppError(409, "PROVIDER_ACTION_UNSUPPORTED", "The payment service did not accept this request. Your subscription is unchanged.");
    }
    return;
  }
  await syncSubscription(subscriptionId, config, provider).catch((error) => {
    if (!(error instanceof ProviderError)) throw error;
  });
}

/* ---------- Before a charge ---------- */

/** The delivery whose charge comes next, when that charge is within reach. */
async function nextCharge(subscription, now) {
  const cycle = await SubscriptionCycle.findOne({ subscription: subscription._id, status: { $in: openCycles }, date: { $gte: dayOf(now) }, providerInvoiceId: { $exists: false } }).sort({ date: 1 });
  if (!cycle) return null;
  const at = chargeMoment(cycle.date, chargeLeadDays);
  return { cycle, at };
}

/**
 * Looks at the next charge ahead of time. From three days before it the box is checked, and from two days
 * before it the food and the delivery place are held. When the box cannot be sent, the charge is stopped
 * at the gateway: by pausing, or before the first charge by cancelling. A charge that still arrives is
 * recorded and returned by the shop.
 */
export async function guardCharge(subscriptionId, config, provider, now = new Date()) {
  const subscription = await Subscription.findById(subscriptionId);
  if (subscription?.status !== "ACTIVE" || !usable(subscription, provider)) return;
  const next = await nextCharge(subscription, now);
  if (!next || +now < +next.at - (chargeHoldHours + 24) * hour || +now >= +next.at || next.cycle.checkoutSession) return;
  const { cycle, at } = next;
  let reason = null;
  if (cycle.status === "SELECTION_REQUIRED") reason = cycleReasons[cycle.reason ?? "SELECTION_MISSED"];
  else if (!cycle.menu) reason = cycleReasons.NO_MENU;
  else {
    try {
      if (+now >= +at - chargeHoldHours * hour) {
        await prepareCycleCheckout(cycle.id, {
          key: `guard-${cycle.id}-${+now}`, requestFingerprint: fingerprintOf(["GUARD", cycle.id, +at]), until: +at + 24 * hour, context: system,
        }, config);
      } else if (cycle.meals.length) {
        const source = await cycleSource(cycle.id);
        const slot = await preferredSlot(subscription, cycle.date);
        if (!slot) reason = cycleReasons.NO_WINDOW;
        else await checkoutState(subscription.user, source, { addressId: subscription.address, slotId: String(slot._id) }, config);
      }
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) throw error;
      reason = error.message;
    }
  }
  // Without a slot at hand yet, or without a choice that is still due, there is nothing to stop.
  if (!reason) return;
  const type = subscription.provider.status === "active" ? "PAUSE" : "CANCEL";
  await commerceTransaction(async (session) => {
    const current = await Subscription.findById(subscriptionId).session(session);
    if (current.status !== "ACTIVE") return;
    current.set({ pending: { type, requestedAt: new Date(), previousStatus: current.status }, status: `${type === "PAUSE" ? "PAUSE" : "CANCEL"}_REQUESTED` });
    if (type === "CANCEL") current.cancellation = { source: "system", reason: reason.slice(0, 300), requestedAt: new Date() };
    notice(current, "CHARGE_STOPPED", `The next box cannot be sent, so we are ${type === "PAUSE" ? "pausing" : "cancelling"} the automatic payment before it is charged. ${reason}`.slice(0, 300));
    await current.save({ session });
    await recordSubscriptionEvent(session, subscriptionId, { type: "CHARGE_STOPPED", cycle: cycle._id, note: reason.slice(0, 300) });
  });
  await sendRequest(subscriptionId, config, provider);
}
