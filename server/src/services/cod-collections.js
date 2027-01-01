import { commerceTransaction } from "../config/commerce-transaction.js";
import { CodCollection } from "../models/index.js";
import { uncollected } from "../utils/payment-fields.js";
import { AppError } from "../utils/app-error.js";
import { recordAudit } from "./audit.js";
import { findOrder, orderPayments } from "./order-lifecycle.js";
import { previousOperation, recordOperation, retryDuplicate } from "./order-records.js";
import { moveStatus, recordPaymentEvent } from "./payment-records.js";
import { fingerprintOf } from "./stock-ledger.js";

const rupees = (minor) => `₹${(minor / 100).toFixed(2)}`;

/**
 * Records the cash that was received for a delivered order. Delivering never marks anything as paid: only
 * this does, once, for the whole amount of the order, with the name of the person who recorded it.
 */
export function recordCodCollection(orderNumber, { amountMinor, reference, note }, context) {
  const operation = { actor: context.actor, key: context.key, kind: "COLLECT", fingerprint: fingerprintOf(["COLLECT", orderNumber, amountMinor, reference ?? null]), requestId: context.requestId };
  return retryDuplicate(() => commerceTransaction(async (session) => {
    const order = await findOrder({ orderNumber }, { session });
    const payments = await orderPayments(order, session);
    if (await previousOperation(operation, session)) return { order, payments };
    const payment = payments.find(({ method }) => method === "cod");
    if (order.status !== "delivered" || !payment) {
      throw new AppError(409, "CASH_COLLECTION_UNAVAILABLE", "Cash can be recorded for a delivered cash-on-delivery order only.");
    }
    if (!uncollected.includes(payment.status)) {
      if (payment.capturedMinor) throw new AppError(409, "PAYMENT_ALREADY_COMPLETED", "The cash of this order is already recorded.");
      throw new AppError(409, "CASH_COLLECTION_UNAVAILABLE", "No cash is outstanding for this order.");
    }
    if (amountMinor !== payment.amountMinor) {
      throw new AppError(409, "PAYMENT_AMOUNT_MISMATCH", `The order total is ${rupees(payment.amountMinor)}. Record the full amount that was received.`);
    }
    const now = new Date(), from = payment.status;
    await CodCollection.create([{
      order: order._id, payment: payment._id, amountMinor, collectedBy: context.actor, collectedAt: now, reference, note, requestId: context.requestId,
    }], { session });
    payment.set({ capturedMinor: amountMinor, capturedAt: now, collectedBy: context.actor });
    moveStatus(payment, "collected");
    await payment.save({ session });
    await recordPaymentEvent(session, payment, { type: "CASH_COLLECTED", from, amountMinor, source: "admin", actor: context.actor, note, requestId: context.requestId });
    await recordAudit(session, { actor: context.actor, requestId: context.requestId, operationId: context.key }, { resourceType: "PAYMENT", action: "COLLECTED", resource: payment._id, label: order.orderNumber });
    await recordOperation({ ...operation, order: order._id }, session);
    return { order, payments };
  }));
}
