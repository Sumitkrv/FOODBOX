import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { DeliveryZone, Order, Payment, User } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { checkoutEndings } from "../utils/delivery-fields.js";
import { windowText } from "../utils/india-time.js";
import { ownCheckout, reconcileCheckout, requireOwnPayment } from "./checkout.js";
import { cycleOrderFields } from "./cycle-records.js";
import { previousOperation, recordEvent, recordOperation } from "./order-records.js";
import { applyPayment } from "./payment-finalization.js";
import { scheduleCheck } from "./payment-jobs.js";
import { paymentStatusView } from "./payment-reads.js";
import { reconcilePayment } from "./payment-reconciliation.js";
import { recordPaymentEvent } from "./payment-records.js";
import { ProviderError } from "./razorpay-provider.js";
import { fingerprintOf } from "./stock-ledger.js";

/*
 * Starting and confirming an online payment. The amount comes from the accepted checkout, never from the
 * browser. An order waits as `pending_payment` on the holds of its checkout: nothing is committed, and
 * the cart is not touched, until the money is verified.
 */

export const onlineAvailable = (config, provider) => config.payments.onlineEnabled && Boolean(provider);
const unavailable = () => new AppError(503, "PAYMENT_METHOD_UNAVAILABLE", "Online payment is not available. Your cart is saved.");
const providerDown = () => new AppError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "We could not reach the payment service. No payment was started. Try again in a moment.");
const leaseMs = 30_000;

/**
 * Makes sure the order exists at the gateway, outside any database transaction. Only one request at a
 * time creates it. After an answer that was lost, the order is looked up by its reference first.
 */
export async function ensureProviderOrder(paymentId, provider) {
  const now = new Date(), leaseId = randomUUID();
  const claimed = await Payment.findOneAndUpdate(
    { _id: paymentId, providerOrderId: { $exists: false }, $or: [{ "operation.leaseUntil": { $exists: false } }, { "operation.leaseUntil": null }, { "operation.leaseUntil": { $lte: now } }] },
    { $set: { "operation.leaseId": leaseId, "operation.leaseUntil": new Date(+now + leaseMs) }, $inc: { "operation.attempts": 1 } },
    { returnDocument: "before" },
  ).lean();
  if (!claimed) {
    // It exists, or another request is creating it right now.
    for (let wait = 0; wait < 10; wait += 1) {
      const current = await Payment.findById(paymentId).select("providerOrderId").lean();
      if (current?.providerOrderId) return current.providerOrderId;
      await delay(300);
    }
    throw new AppError(409, "PAYMENT_IN_PROGRESS", "This payment is being set up. Try again in a moment.");
  }
  const { reference } = claimed.operation, filter = { _id: paymentId, "operation.leaseId": leaseId }, done = { "operation.leaseId": 1, "operation.leaseUntil": 1 };
  const matching = async () => (await provider.findOrders(reference)).find((order) => order.amountMinor === claimed.amountMinor && order.currency === claimed.currency);
  try {
    let order = claimed.operation.attempts ? await matching() : undefined;
    if (!order) {
      const local = await Order.findById(claimed.order).select("orderNumber paymentDueAt").lean();
      try {
        order = await provider.createOrder({
          amountMinor: claimed.amountMinor, currency: claimed.currency, reference,
          captureMinutes: Math.ceil((+(local.paymentDueAt ?? Date.now()) - Date.now()) / 60_000),
          notes: { foodbox_order: local.orderNumber },
        });
      } catch (error) {
        // The gateway takes each reference once. A refusal can mean that an earlier request did arrive.
        order = error.outcome === "rejected" ? await matching() : undefined;
        if (!order) throw error;
      }
    }
    if (order.amountMinor !== claimed.amountMinor || order.currency !== claimed.currency) throw new ProviderError("unknown", "ORDER_MISMATCH");
    await Payment.updateOne(filter, { $set: { providerOrderId: order.id, "operation.state": "succeeded" }, $unset: { ...done, "operation.lastError": 1 } });
    await scheduleCheck("payment", paymentId, { delaySeconds: 120 });
    return order.id;
  } catch (error) {
    await Payment.updateOne(filter, { $set: { "operation.state": error.outcome === "rejected" ? "failed" : "unknown", "operation.lastError": error.code ?? error.name }, $unset: done });
    await scheduleCheck("payment", paymentId, { delaySeconds: 60 });
    if (!(error instanceof ProviderError)) throw error;
    throw providerDown();
  }
}

const by = (user) => ({ actor: user, service: "checkout" });

const orderOfCheckout = async (checkout, session = null) => {
  const order = await Order.findOne({ checkoutSession: checkout }).session(session);
  return { order, payment: order && await Payment.findOne({ order: order._id }).session(session) };
};

const paidAlready = () => new AppError(409, "PAYMENT_ALREADY_COMPLETED", "This checkout is already paid. Open your orders to see it.");

/**
 * The order and payment that wait for online money, on the holds of a checkout. `providerOrderId` is set
 * when the gateway made its order already, as it does for an automatic charge.
 */
export async function openOrder(session, checkout, { key, requestId, provider, providerOrderId, source, actor, actorRole }) {
  const orderId = new Types.ObjectId(), zone = await DeliveryZone.findById(checkout.zone).select("name").session(session).lean();
  const { items, address, pricing, delivery } = checkout.toObject();
  const [order] = await Order.create([{
    _id: orderId, user: checkout.user, ...await cycleOrderFields(checkout, session), checkoutSession: checkout._id, idempotencyKey: key,
    reservation: checkout.inventoryReservation, slotReservation: checkout.slotReservation,
    ...(checkout.couponRedemption && { couponRedemption: checkout.couponRedemption }),
    status: "pending_payment", paymentDueAt: checkout.expiresAt, paymentMethod: "online", items, address, pricing,
    delivery: { slot: checkout.slot, label: windowText(delivery), startsAt: delivery.startsAt, endsAt: delivery.endsAt, date: delivery.date, zone: checkout.zone, zoneName: zone?.name },
  }], { session });
  const [payment] = await Payment.create([{
    order: order._id, attemptNumber: 1, provider: provider.id, providerAccount: provider.mode, method: "online", amountMinor: pricing.totalMinor, status: "pending_payment",
    ...(providerOrderId && { providerOrderId }),
    // At most 40 characters, the limit of the gateway for a receipt.
    operation: { reference: `fb_${order.orderNumber.slice(4)}`, state: providerOrderId ? "succeeded" : "pending", attempts: 0 },
  }], { session });
  await recordEvent(order, { to: "pending_payment", source, actor, actorRole, operationId: key, requestId }, session);
  await recordPaymentEvent(session, payment, { type: "PAYMENT_STARTED", amountMinor: payment.amountMinor, source, actor, requestId });
  checkout.paymentStartedAt = new Date();
  await checkout.save({ session });
  return { order, payment };
}

/** Creates, or finds again, the one order and payment of a checkout, in one transaction. */
function openPayment(user, checkoutId, fingerprint, operation, context, config, provider) {
  return commerceTransaction(async (session) => {
    const checkout = await ownCheckout(user, checkoutId, session);
    let { order, payment } = await orderOfCheckout(checkout._id, session);
    if (payment?.capturedMinor) throw paidAlready();
    if (checkout.status === "CONSUMED") throw paidAlready();
    if (checkout.status !== "HELD" || checkout.expiresAt <= new Date()) {
      throw new AppError(409, "CHECKOUT_EXPIRED", `${checkoutEndings[checkout.endReason ?? "TIME_RAN_OUT"]} Start the checkout again.`);
    }
    if (checkout.fingerprint !== fingerprint) throw new AppError(409, "QUOTE_CHANGED", "This is not the checkout that you accepted. Review it again.");
    if (payment?.status === "authorized") throw new AppError(409, "PAYMENT_IN_PROGRESS", "Your bank approved a payment that is not confirmed yet. Wait a moment before paying again.");
    if (payment?.status === "reconciliation_required") throw new AppError(409, "PAYMENT_RECONCILIATION_REQUIRED", "A payment for this checkout has to be checked by the shop. Do not pay again.");

    if (!order) {
      await requireOwnPayment(checkout, session);
      ({ order, payment } = await openOrder(session, checkout, {
        key: context.key, requestId: context.requestId, provider, source: "checkout", actor: user, actorRole: "CUSTOMER",
      }));
    }
    if (!await previousOperation(operation, session)) await recordOperation({ ...operation, order: order._id }, session);
    return { order, payment };
  });
}

/** What Razorpay Checkout needs in the browser. All of it may be seen by the customer. */
async function launch(order, payment, providerOrderId, provider) {
  const customer = await User.findById(order.user).select("name email").lean();
  return {
    provider: provider.id, mode: provider.mode, keyId: provider.publicKey, providerOrderId, orderNumber: order.orderNumber,
    amountMinor: payment.amountMinor, currency: payment.currency, expiresAt: order.paymentDueAt, serverTime: new Date(),
    customer: { name: customer.name, email: customer.email, contact: order.address.phone },
  };
}

/**
 * Prepares a payment for a held checkout. Calling it again for the same checkout returns the same order,
 * after asking the gateway whether an earlier try already paid it.
 */
export async function startPayment(user, checkoutId, { fingerprint }, context, config, provider) {
  if (!onlineAvailable(config, provider)) throw unavailable();
  const operation = { actor: user, key: context.key, kind: "PAY", fingerprint: fingerprintOf(["PAY", checkoutId, fingerprint]), requestId: context.requestId };
  await previousOperation(operation);
  await ownCheckout(user, checkoutId);
  await reconcileCheckout(checkoutId, config, by(user));
  const earlier = await orderOfCheckout(checkoutId);
  if (earlier.payment?.providerOrderId) {
    // Without an answer it is still safe to go on: the gateway captures one payment per order.
    await reconcilePayment(earlier.payment.id, provider, { source: "reconciliation", actor: user }).catch((error) => {
      if (!(error instanceof ProviderError)) throw error;
    });
  }
  const attempt = () => openPayment(user, checkoutId, fingerprint, operation, context, config, provider);
  const { order, payment } = await attempt().catch((error) => {
    // Two requests for the same checkout at once. The second run finds the order of the first.
    if (error.code !== 11000) throw error;
    return attempt();
  });
  const providerOrderId = payment.providerOrderId ?? await ensureProviderOrder(payment.id, provider);
  return launch(order, payment, providerOrderId, provider);
}

/**
 * The browser reports a finished Checkout. Nothing it says is believed by itself: the signature is checked
 * against the order ID that is stored here, and the payment is then read from the gateway.
 */
export async function verifyPayment(user, input, context, config, provider) {
  const { orderNumber, razorpayOrderId, razorpayPaymentId, razorpaySignature } = input;
  const order = await Order.findOne({ orderNumber, user });
  const payment = order && await Payment.findOne({ order: order._id, method: "online" });
  if (!payment) throw new AppError(404, "NOT_FOUND", "This order was not found.");
  if (!provider || provider.mode !== payment.providerAccount) throw unavailable();
  const forged = () => new AppError(400, "PAYMENT_SIGNATURE_INVALID", "This payment confirmation could not be verified. Check the payment status of your order.");
  if (!payment.providerOrderId || razorpayOrderId !== payment.providerOrderId) throw forged();
  if (!provider.verifyCheckout(payment.providerOrderId, razorpayPaymentId, razorpaySignature)) throw forged();

  let observed;
  try {
    observed = await provider.fetchPayment(razorpayPaymentId);
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.outcome === "rejected") throw forged();
    await scheduleCheck("payment", payment._id, { delaySeconds: 30 });
    return paymentStatusView(order._id, config, provider);
  }
  if (observed.providerPaymentId !== razorpayPaymentId || observed.providerOrderId !== payment.providerOrderId) throw forged();
  await applyPayment(observed, { source: "verification", actor: user, requestId: context.requestId }, provider);
  if (observed.currency !== payment.currency) throw new AppError(409, "PAYMENT_CURRENCY_MISMATCH", "This payment is in another currency. The shop has to check it.");
  if (observed.amountMinor !== payment.amountMinor) throw new AppError(409, "PAYMENT_AMOUNT_MISMATCH", "The amount of this payment does not match your order. The shop has to check it.");
  return paymentStatusView(order._id, config, provider);
}
