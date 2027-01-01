/*
 * The vocabulary of payments. `src/lib/payment-labels.js` names every value for the browser, and a unit
 * test compares the two.
 */

/** The financial state of an order's payment. It never follows from a fulfillment step. */
export const paymentStatuses = Object.freeze([
  "pending_payment", "authorized", "captured", "failed", "pending_collection", "collected",
  "refund_pending", "partially_refunded", "refunded", "reconciliation_required", "cancelled",
  // What cash-on-delivery orders from before Phase 9 have.
  "pending",
]);

/** Every allowed change of that state. A late or repeated message cannot move it backwards. */
export const paymentTransitions = Object.freeze({
  pending_payment: ["authorized", "captured", "failed", "cancelled", "reconciliation_required"],
  authorized: ["captured", "failed", "cancelled", "reconciliation_required"],
  failed: ["pending_payment", "authorized", "captured", "cancelled", "reconciliation_required"],
  // Money can still arrive after the order was closed. It is recorded, and staff return it.
  cancelled: ["authorized", "captured", "reconciliation_required"],
  reconciliation_required: ["authorized", "captured", "failed", "cancelled"],
  captured: ["refund_pending", "partially_refunded", "refunded"],
  pending_collection: ["collected", "cancelled"],
  pending: ["collected", "cancelled"],
  collected: ["refund_pending", "partially_refunded", "refunded"],
  refund_pending: ["captured", "collected", "partially_refunded", "refunded"],
  partially_refunded: ["refund_pending", "refunded"],
  refunded: [],
});

/** Cash that is still to be collected, under either name. */
export const uncollected = Object.freeze(["pending_collection", "pending"]);
/** Money that arrived and was not fully returned. */
export const paidStatuses = Object.freeze(["captured", "collected", "refund_pending", "partially_refunded"]);

/** One try of the customer, as the payment provider reports it. */
export const attemptStatuses = Object.freeze(["created", "authorized", "captured", "failed", "refunded"]);
export const paymentInstruments = Object.freeze(["upi", "card", "netbanking", "wallet", "emi", "other"]);

export const refundStatuses = Object.freeze(["requested", "pending", "processed", "failed", "reconciliation_required"]);
/** A refund that may still happen. Its amount stays set aside. */
export const openRefundStatuses = Object.freeze(["requested", "pending", "reconciliation_required"]);

/** Why a payment needs a person. */
export const paymentExceptions = Object.freeze({
  LATE_CAPTURE: "The payment arrived after the order could no longer be confirmed. Return the money.",
  EXTRA_CAPTURE: "The customer was charged more than once. Return the extra payment.",
  AMOUNT_MISMATCH: "The amount or currency of the payment does not match the order.",
  REFUND_DUE: "A paid order was cancelled. Return the money.",
  REFUND_UNCLEAR: "The result of a refund is not known. It is being checked.",
  REFUND_MISMATCH: "The payment provider reports more refunded money than this record allows.",
  CHECKS_EXHAUSTED: "Automatic checks gave up. Reconcile this payment by hand.",
});
