// Words for orders. A unit test compares the codes with the API.
export const orderStages = ["pending_payment", "confirmed", "preparing", "packed", "out_for_delivery", "delivered"];
export const orderStatuses = [...orderStages, "cancelled", "delivery_failed", "fulfillment_exception"];
export const terminalStatuses = ["delivered", "cancelled"];
export const paymentStates = ["pending_payment", "authorized", "captured", "failed", "pending_collection", "collected", "refund_pending", "partially_refunded", "refunded", "reconciliation_required", "cancelled"];
export const orderViews = [["all", "All orders"], ["active", "Active"], ["delivered", "Delivered"], ["cancelled", "Cancelled"]];
export const actionLabels = {
  prepare: "Start preparation", issue: "Issue ingredients", pack: "Confirm packing", dispatch: "Record dispatch",
  deliver: "Record delivery", "fail-delivery": "Record failed delivery", "report-exception": "Report a problem", resume: "Resume order",
  reallocate: "Use other stock", cancel: "Cancel order", "collect-cash": "Record cash collected",
};

const labels = {
  pending_payment: "Pending payment", confirmed: "Confirmed", preparing: "Preparing", packed: "Packed",
  out_for_delivery: "Out for delivery", delivered: "Delivered", cancelled: "Cancelled", delivery_failed: "Delivery failed",
  fulfillment_exception: "Needs attention",
  pending_collection: "Pending collection", pending: "Pending", authorized: "Authorized", captured: "Paid", failed: "Failed", partially_refunded: "Partially refunded", refunded: "Refunded",
  collected: "Cash received", refund_pending: "Refund pending", reconciliation_required: "Being checked",
  online: "Online payment", cod: "Cash on delivery", upi: "UPI", card: "Card", mandate: "Payment mandate",
};
const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
export const orderLabel = (code) => labels[code] ?? "Unavailable";
// Orders from before Phase 9 say `pending` for cash that is still to be collected.
export const paymentLabel = (payment) => payment?.method === "cod" && payment.status === "pending" ? "Pending collection" : orderLabel(payment?.status);
export const orderTime = (value) => `${time.format(new Date(value))} IST`;
export const orderPath = (number) => `/dashboard/orders/${number}`;
export const confirmationPath = (number) => `${orderPath(number)}/confirmation`;
export const itemSummary = (items) => items.map(({ name, quantity }) => quantity > 1 ? `${quantity} × ${name}` : name).join(", ");
