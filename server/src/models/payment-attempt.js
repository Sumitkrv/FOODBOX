import { model, Schema } from "mongoose";
import { attemptStatuses, paymentInstruments } from "../utils/payment-fields.js";
import { documentOptions, minorAmount, reference, slug, text } from "./schema-fields.js";

// One try of a customer, as the payment provider reports it. It holds no card number, no UPI address,
// and no other details of how the customer paid beyond the kind of instrument.
const attemptSchema = new Schema({
  payment: { ...reference("Payment"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  provider: { ...slug(40), immutable: true },
  providerAccount: { ...text(120), immutable: true },
  providerOrderId: { ...text(160), immutable: true },
  providerPaymentId: { ...text(160), immutable: true },
  status: { type: String, enum: attemptStatuses, required: true },
  instrument: { type: String, enum: paymentInstruments },
  // What the provider says. It can differ from the order, which is then an exception.
  amountMinor: minorAmount(),
  currency: text(3),
  errorCode: text(80, false),
  errorReason: text(120, false),
  capturedAt: Date,
  // Set on a second charge of an order that was already paid. Its refunds are counted here.
  extra: Boolean,
  refundedMinor: { ...minorAmount(), default: 0 },
  refundPendingMinor: { ...minorAmount(), default: 0 },
  source: { type: String, enum: ["checkout", "webhook", "reconciliation"], required: true },
}, { ...documentOptions, optimisticConcurrency: true });

attemptSchema.index({ provider: 1, providerAccount: 1, providerPaymentId: 1 }, { unique: true });
attemptSchema.index({ payment: 1, createdAt: 1 });
attemptSchema.index({ status: 1, createdAt: -1 });

export const PaymentAttempt = model("PaymentAttempt", attemptSchema);
