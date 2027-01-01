import { commerceTransaction } from "../config/commerce-transaction.js";
import { CheckoutSession, InventoryReservation, Order, OrderStatusHistory, Payment, StockBatch } from "../models/index.js";
import { orderTransitions, uncollected } from "../models/order-status.js";
import { AppError } from "../utils/app-error.js";
import { endHeld, expireCheckout } from "./checkout-holds.js";
import { releaseOrderAllocation } from "./order-inventory.js";
import { amountOwed, recordPaymentEvent, refreshAttention } from "./payment-records.js";
import { moveOrder, previousOperation, recordEvent, recordOperation, requireVersion, retryDuplicate, signature } from "./order-records.js";
import { recordAudit } from "./audit.js";
import { blockedAllocations, consumeReservation, ingredientsOfReservation, reallocateReservation } from "./reservations.js";
import { stockChanged } from "./stock-changes.js";
import { fingerprintOf } from "./stock-ledger.js";

// Money that may still arrive: nobody cancels until the gateway has said what happened.
const unsettled = new Set(["authorized", "reconciliation_required"]);
const paidStates = new Set(["captured", "collected", "refund_pending", "partially_refunded"]);
/** Online money can go back through the gateway, so a paid online order can be cancelled with a refund due. */
const refundableOnCancel = (payment) => payment.method === "online" && paidStates.has(payment.status);
const blocksCancellation = (payment) => unsettled.has(payment.status) || (paidStates.has(payment.status) && !refundableOnCancel(payment));
const minute = 60_000;

/** The recorded events of an order, oldest first. Orders from before Phase 9 keep their earlier entries. */
export async function orderHistory(order, session = null) {
  const events = await OrderStatusHistory.find({ order: order._id }).sort({ sequence: 1 }).session(session).lean();
  const older = (order.history ?? []).map(({ status, at, source, reason, actor }) => ({ to: status, at, source, reason, actor }));
  if (older.length || events.length) return [...older, ...events];
  const at = order.status === "delivered" && order.deliveredAt ? order.deliveredAt : order.updatedAt ?? order.createdAt;
  return [{ to: order.status, at, source: "legacy" }];
}

/** When a customer's own cancellation ends. */
export const cancelDeadline = (order, config) => order.delivery && new Date(+order.delivery.startsAt - (config?.orders.cancelCutoffMinutes ?? 0) * minute);

export function canCancel(order, payments, source, config, at = new Date()) {
  if (!orderTransitions[order.status].includes("cancelled") || payments.some(blocksCancellation)) return false;
  if (source === "system") return order.status === "pending_payment" && Boolean(order.paymentDueAt && order.paymentDueAt <= at);
  if (source === "admin") return true;
  // A customer cancels before the kitchen starts. An order that is stuck may also be cancelled, unless it was packed.
  const open = ["pending_payment", "confirmed"].includes(order.status) || (order.status === "fulfillment_exception" && order.stockState !== "consumed");
  return open && (!order.delivery || cancelDeadline(order, config) > at);
}

export async function findOrder(filter, { session } = {}) {
  const order = await Order.findOne(filter).session(session ?? null);
  if (!order) throw new AppError(404, "NOT_FOUND", "This order was not found.");
  return order;
}

export function orderPayments(order, session) {
  return Payment.find({ order: order._id }).sort({ attemptNumber: -1 }).session(session ?? null);
}

const reload = async (filter, session) => {
  const order = await findOrder(filter, { session });
  return { order, payments: await orderPayments(order, session) };
};

/**
 * Runs one change of an order: once per key, in one transaction, and only for the version that the
 * person looked at. A repeated request returns the order as it is now.
 */
function changeOnce(filter, { kind, context, content, version }, work) {
  const operation = { actor: context.actor, key: context.key, kind, fingerprint: fingerprintOf([kind, content, version ?? null]), requestId: context.requestId };
  return retryDuplicate(() => commerceTransaction(async (session) => {
    const { order, payments } = await reload(filter, session);
    const done = await previousOperation(operation, session);
    if (done) {
      if (String(done.order) !== order.id) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "This operation key was already used for a different request.");
      return { order, payments, replayed: true };
    }
    if (await work({ order, payments, session }) !== false) await recordOperation({ ...operation, order: order._id }, session);
    return { order, payments };
  }));
}

async function afterStockChange(order) {
  if (order.reservation) await stockChanged(ingredientsOfReservation(order.reservation));
}

/* ---------- Cancellation ---------- */

/** Cancels an order and gives back what it may give back, in one transaction. Repeating it changes nothing. */
export async function cancelOrder(filter, { version, reason }, context, config) {
  const content = [filter.orderNumber ?? String(filter._id), reason ?? null];
  const result = await changeOnce(filter, { kind: "CANCEL", context, content, version }, async ({ order, payments, session }) => {
    if (order.status === "cancelled") return false;
    requireVersion(order, version);
    if (!canCancel(order, payments, context.source, config)) {
      throw new AppError(409, "CANCELLATION_UNAVAILABLE", "This order can no longer be cancelled here.");
    }
    // An online order that waits for its payment holds nothing itself. Ending its checkout closes it.
    if (order.status === "pending_payment" && order.checkoutSession && await CheckoutSession.exists({ _id: order.checkoutSession, status: "HELD" }).session(session)) {
      await endHeld(order.checkoutSession, "CANCELLED", "ORDER_CANCELLED", { actor: context.actor, service: "orders", requestId: context.requestId }, session,
        { source: context.source, actor: context.actor, reason });
      return true;
    }
    await releaseOrderAllocation(order, { actor: context.actor, service: "orders", reason }, session);
    for (const payment of payments) {
      if (uncollected.includes(payment.status)) payment.status = "cancelled";
      else if (refundableOnCancel(payment)) {
        // The whole amount is owed. Staff send the refund: nothing is returned without a person.
        payment.refundDueMinor = amountOwed(payment);
        await recordPaymentEvent(session, payment, { type: "REFUND_DUE", from: payment.status, amountMinor: payment.refundDueMinor, source: context.source, actor: context.actor, note: reason });
        await refreshAttention(session, payment, { hint: "REFUND_DUE" });
      } else continue;
      await payment.save({ session });
    }
    order.cancellation = { source: context.source, actor: context.actor, reason };
    order.exception = undefined;
    await moveOrder(order, "cancelled", context, session, { reason });
    return true;
  });
  // A closed checkout saved the order and its payment on its own, so both are read again.
  const current = await reload(filter);
  if (!result.replayed) await afterStockChange(current.order);
  return { ...current, replayed: result.replayed };
}

/* ---------- Fulfillment ---------- */

const blockedText = { EXPIRED: "has expired or expires too early", QUARANTINED: "is in quarantine", RECALLED: "was recalled", ARCHIVED: "was archived", EXPIRY_UNKNOWN: "has no confirmed expiry" };

/** Batches of an order that may no longer go into the box, or are in a box that may not leave. */
async function blockedFor(order, session) {
  if (!order.reservation) return [];
  const reservation = await InventoryReservation.findById(order.reservation).session(session);
  if (!["COMMITTED", "CONSUMED"].includes(reservation?.state)) return [];
  const until = new Date(Math.max(Date.now(), +(reservation.neededUntil ?? 0)));
  return blockedAllocations(reservation, session, until);
}

async function requireUsableBatches(order, session) {
  const [blocked] = await blockedFor(order, session);
  if (blocked) throw new AppError(409, "BATCH_BLOCKED", `Batch ${blocked.batch.reference} ${blockedText[blocked.block]}. This order needs a decision before it can continue.`);
}

async function requirePreconditions(order, status, session) {
  if (status === "preparing" && order.reservation) {
    const reservation = await InventoryReservation.findById(order.reservation).select("state").session(session).lean();
    if (reservation?.state !== "COMMITTED") throw new AppError(409, "RESERVATION_CLOSED", "The ingredients of this order are not set aside.");
  }
  if (status === "packed" && order.reservation && order.stockState !== "consumed") {
    throw new AppError(409, "INVENTORY_NOT_ISSUED", "Issue the ingredients of this order before confirming that it is packed.");
  }
  if (["preparing", "packed", "out_for_delivery"].includes(status)) await requireUsableBatches(order, session);
}

const manualException = "We hit a problem with your order and are looking into it.";

/** Runs a change and records the exception when a blocked batch refused it. */
async function flagOnBlock(number, work) {
  try {
    return await work();
  } catch (error) {
    if (error.code === "BATCH_BLOCKED") await flagBlockedOrders({ orderNumber: number });
    throw error;
  }
}

/** One step of fulfillment, recorded by an administrator. */
export function transitionOrder(number, { version, status, reason }, context) {
  return flagOnBlock(number, () => changeOnce({ orderNumber: number }, { kind: "TRANSITION", context, content: [number, status, reason ?? null], version }, async ({ order, session }) => {
    requireVersion(order, version);
    // Only the verified payment confirms an online order: it commits the ingredients and the delivery place.
    if (order.status === "pending_payment") throw new AppError(409, "PAYMENT_REQUIRED", "A verified payment is required before confirming this order.");
    // An order in an exception returns only through its resolution.
    if (order.status === "fulfillment_exception") throw new AppError(409, "INVALID_ORDER_TRANSITION", "Resolve the fulfillment exception of this order first.");
    if (!orderTransitions[order.status].includes(status)) throw new AppError(409, "INVALID_ORDER_TRANSITION", "That status does not follow the current fulfillment stage.");
    await requirePreconditions(order, status, session);
    if (status === "fulfillment_exception") {
      order.exception = { code: "OPERATIONAL", message: reason, from: order.status, at: new Date() };
      return moveOrder(order, status, context, session, { reason: manualException, note: reason });
    }
    return moveOrder(order, status, context, session, { reason });
  }));
}

/** The ingredients leave the shelf for the box: the stock goes down once, with a movement for every batch. */
export async function issueInventory(number, { version }, context) {
  const result = await flagOnBlock(number, () => changeOnce({ orderNumber: number }, { kind: "ISSUE", context, content: [number], version }, async ({ order, session }) => {
    requireVersion(order, version);
    if (order.status !== "preparing") throw new AppError(409, "INVALID_ORDER_TRANSITION", "Ingredients are issued while an order is being prepared.");
    if (order.stockState === "consumed") throw new AppError(409, "INVENTORY_ALREADY_ISSUED", "The ingredients of this order were already issued.");
    if (!order.reservation || order.stockState !== "reserved") throw new AppError(409, "RESERVATION_CLOSED", "This order has no ingredients set aside.");
    await requireUsableBatches(order, session);
    await consumeReservation(order.reservation, { operationId: `order:${order.id}:consume` }, { actor: context.actor, service: "orders", requestId: context.requestId }, session);
    order.stockState = "consumed";
    order.issuedAt = new Date();
    await order.save({ session });
    await recordEvent(order, { from: order.status, event: "ORDER_INGREDIENTS_ISSUED", ...signature(context) }, session);
    await recordAudit(session, { actor: context.actor, requestId: context.requestId, operationId: context.key }, { resourceType: "ORDER", action: "ISSUED", resource: order._id, label: "ingredients" });
    return true;
  }));
  if (!result.replayed) await afterStockChange(result.order);
  return result;
}

/**
 * Lets a stopped order continue: with other batches of the same ingredients, or unchanged once the
 * problem is over. Nothing is ever replaced by another ingredient. Cancelling is the third way out.
 */
export async function resolveException(number, { version, action, reason }, context) {
  const result = await changeOnce({ orderNumber: number }, { kind: "RESOLVE", context, content: [number, action, reason], version }, async ({ order, session }) => {
    requireVersion(order, version);
    if (order.status !== "fulfillment_exception") throw new AppError(409, "INVALID_ORDER_TRANSITION", "This order has no open fulfillment exception.");
    if (action === "reallocate") {
      if (!order.reservation || order.stockState !== "reserved") throw new AppError(409, "RESERVATION_CLOSED", "Ingredients that were issued cannot be exchanged.");
      await reallocateReservation(order.reservation, { operationId: `order:${order.id}:resolve:${context.key}` }, { actor: context.actor, service: "orders", requestId: context.requestId }, session);
    }
    await requireUsableBatches(order, session);
    const back = order.exception?.from ?? "confirmed";
    order.exception = undefined;
    await moveOrder(order, back, context, session, { note: reason, event: "ORDER_EXCEPTION_RESOLVED" });
    await recordAudit(session, { actor: context.actor, requestId: context.requestId, operationId: context.key }, { resourceType: "ORDER", action: "RESOLVED", resource: order._id, label: action });
    return true;
  });
  if (!result.replayed) await afterStockChange(result.order);
  return result;
}

/**
 * Stops the orders whose batches were quarantined, recalled, or have expired, and records why. It
 * changes no stock. The background job calls it too, so nothing is missed after a restart.
 */
export async function flagBlockedOrders({ batch, orderNumber, limit = 200, onError } = {}) {
  const working = ["confirmed", "preparing", "packed"];
  let match = [];
  if (!orderNumber) {
    const batches = batch ? [batch] : (await StockBatch.find({
      $or: [{ status: { $in: ["QUARANTINED", "RECALLED"] } }, { expiresAt: { $lte: new Date() }, reservedMilli: { $gt: 0 } }],
    }).select("_id").limit(limit).lean()).map(({ _id }) => _id);
    if (!batches.length) return 0;
    match = [
      { $lookup: { from: InventoryReservation.collection.name, localField: "reservation", foreignField: "_id", as: "held" } },
      { $match: { "held.allocations.batch": { $in: batches.map((id) => new StockBatch.base.Types.ObjectId(String(id))) } } },
    ];
  }
  const found = await Order.aggregate([{ $match: { status: { $in: working }, ...(orderNumber && { orderNumber }) } }, ...match, { $limit: limit }, { $project: { _id: 1 } }]);
  let flagged = 0;
  for (const { _id } of found) {
    try {
      flagged += await commerceTransaction(async (session) => {
        const order = await Order.findOne({ _id, status: { $in: working } }).session(session);
        const blocked = order ? await blockedFor(order, session) : [];
        if (!blocked.length) return 0;
        const message = blocked.map(({ batch: record, block }) => `Batch ${record.reference} ${blockedText[block]}.`).join(" ").slice(0, 300);
        order.exception = { code: "BATCH_BLOCKED", message, from: order.status, at: new Date() };
        await moveOrder(order, "fulfillment_exception", { source: "system", service: "expiry-sweep" }, session, { reason: manualException, note: message });
        return 1;
      });
    } catch (error) {
      // The next round finds the order again.
      onError?.(error, _id);
    }
  }
  return flagged;
}

/* ---------- Expiry ---------- */

export async function expirePendingOrders(logger, now = new Date()) {
  const orders = await Order.find({
    status: "pending_payment", paymentDueAt: { $type: "date", $lte: now },
    $or: [{ expiryRetryAt: { $exists: false } }, { expiryRetryAt: { $lte: now } }],
  })
    .sort({ paymentDueAt: 1, _id: 1 }).limit(30).select("_id").lean();
  for (const { _id } of orders) {
    try {
      // The holds of an online order belong to its checkout, and end with it.
      const order = await Order.findById(_id).select("checkoutSession").lean();
      if (order.checkoutSession && await CheckoutSession.exists({ _id: order.checkoutSession, status: "HELD" })) await expireCheckout(order.checkoutSession, { service: "orders" });
      else await cancelOrder({ _id }, { reason: "The payment window expired." }, { source: "system", service: "orders" });
    } catch (error) {
      logger.warn({ orderId: String(_id), code: error.code, errorType: error.name }, "Expired order could not be released");
      await Order.updateOne({ _id, status: "pending_payment" }, { $set: { expiryRetryAt: new Date(+now + 5 * 60_000) } });
    }
  }
}
