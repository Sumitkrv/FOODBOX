// Words for payments and refunds. A unit test compares the codes with the API.
export const attemptLabels = { created: "Started", authorized: "Approved by the bank, not captured", captured: "Paid", failed: "Failed", refunded: "Refunded" };
export const instrumentLabels = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI", other: "Other" };
export const refundLabels = { requested: "Requested", pending: "Processing", processed: "Processed", failed: "Failed", reconciliation_required: "Being checked" };
export const exceptionLabels = {
  LATE_CAPTURE: "Late payment", EXTRA_CAPTURE: "Charged twice", AMOUNT_MISMATCH: "Amount does not match", REFUND_DUE: "Refund due",
  REFUND_UNCLEAR: "Refund result unknown", REFUND_MISMATCH: "Refund totals differ", CHECKS_EXHAUSTED: "Automatic checks gave up",
};
export const payMethodLabels = { online: "Online payment", cod: "Cash on delivery" };

/** `PAYMENT_WINDOW_CLOSED` reads as "Payment window closed". */
export const eventText = (type) => type.charAt(0) + type.slice(1).toLowerCase().replaceAll("_", " ");

/** True while the gateway may still change what is true about this money. */
export const paymentUnsettled = (payment) => Boolean(payment) && (payment.refundPendingMinor > 0
  || (payment.method === "online" && payment.orderStatus !== "cancelled" && ["pending_payment", "authorized", "reconciliation_required"].includes(payment.status)));
