import { model, Schema } from "mongoose";
import { refundStatuses } from "../utils/payment-fields.js";
import { currency, documentOptions, embeddedOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const refundSchema = new Schema({
  payment: { ...reference("Payment"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  // Set when the refund returns a second charge instead of the payment of the order.
  attempt: { ...reference("PaymentAttempt", false), immutable: true },
  // Our own number. A gateway gets it as the receipt and as the idempotency key.
  reference: { ...text(40), immutable: true },
  key: { ...text(100, false), immutable: true },
  fingerprint: { ...text(64, false), immutable: true },
  // `gateway` money goes back through the provider. `offline` is money that staff returned themselves.
  channel: { type: String, enum: ["gateway", "offline"], required: true, immutable: true },
  // `gateway` here means it was made outside FOODBOX, such as in the provider's dashboard.
  source: { type: String, enum: ["admin", "gateway"], required: true, immutable: true },
  amountMinor: { ...minorAmount(), immutable: true },
  currency: { ...currency(), default: () => "INR", immutable: true },
  reason: text(300),
  requestedBy: reference("User", false),
  authorizedBy: reference("User", false),
  status: { type: String, enum: refundStatuses, required: true, default: "requested" },
  providerPaymentId: { ...text(160, false), immutable: true },
  providerRefundId: text(160, false),
  // For an offline refund: the number of the transfer or voucher that proves it.
  offlineReference: { ...text(120, false), immutable: true },
  failureCode: text(80, false),
  processedAt: Date,
  operation: { type: new Schema({ leaseId: text(64, false), leaseUntil: Date, attempts: integer(0), lastError: text(80, false) }, embeddedOptions) },
  history: [new Schema({
    status: { type: String, enum: refundStatuses, required: true },
    at: { type: Date, required: true },
    source: text(20),
    actor: reference("User", false),
    note: text(300, false),
  }, embeddedOptions)],
}, { ...documentOptions, optimisticConcurrency: true });

refundSchema.index({ reference: 1 }, { unique: true });
refundSchema.index({ requestedBy: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });
refundSchema.index({ providerRefundId: 1 }, { unique: true, partialFilterExpression: { providerRefundId: { $type: "string" } } });
refundSchema.index({ payment: 1, createdAt: 1 });
refundSchema.index({ status: 1, updatedAt: -1 });

export const Refund = model("Refund", refundSchema);
