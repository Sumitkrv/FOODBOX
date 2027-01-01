import { model, Schema } from "mongoose";
import { paymentExceptions, paymentInstruments, paymentStatuses } from "../utils/payment-fields.js";
import { currency, documentOptions, embeddedOptions, integer, minorAmount, reference, slug, text } from "./schema-fields.js";

// The call that creates the order at the payment provider. It is written before the call, so that a lost
// answer can be looked up by `reference` instead of being sent again blindly.
const operationSchema = new Schema({
  reference: text(40),
  state: { type: String, enum: ["pending", "succeeded", "failed", "unknown"], required: true },
  leaseId: text(64, false),
  leaseUntil: Date,
  attempts: integer(0),
  lastError: text(80, false),
}, embeddedOptions);

const note = (codes) => new Schema({ code: { type: String, ...(codes && { enum: codes }), required: true }, message: text(300, false), at: { type: Date, required: true } }, embeddedOptions);

// The money of one order. An order has one of these, and every try of the customer is a `PaymentAttempt`.
const paymentSchema = new Schema({
  order: { ...reference("Order"), immutable: true },
  attemptNumber: { ...integer(1, 100), immutable: true },
  provider: { ...slug(40), immutable: true },
  // "test" or "live" for a gateway. Provider identifiers are unique inside it.
  providerAccount: { ...text(120, false), immutable: true },
  providerOrderId: text(160, false),
  // The provider payment that paid the order.
  providerPaymentId: text(160, false),
  // `online` is paid through the gateway. `upi`, `card`, and `mandate` are not used any more.
  method: { type: String, enum: ["online", "upi", "card", "cod", "mandate"], required: true, immutable: true },
  instrument: { type: String, enum: paymentInstruments },
  currency: { ...currency(), default: () => "INR", immutable: true },
  amountMinor: { ...minorAmount(), immutable: true },
  capturedMinor: { ...minorAmount(), default: 0 },
  refundedMinor: { ...minorAmount(), default: 0 },
  // Refunds that were asked for and not finished. Refunded and pending together never exceed the capture.
  refundPendingMinor: { ...minorAmount(), default: 0 },
  // What the shop still has to return after a cancellation or a charge that could not be used.
  refundDueMinor: { ...minorAmount(), default: 0 },
  status: {
    type: String,
    enum: paymentStatuses,
    default: "pending_payment",
    required: true,
  },
  capturedAt: Date,
  collectedBy: reference("User", false),
  failedAt: Date,
  // The last failed try, in words that are safe to show.
  lastFailure: { type: note() },
  // Set while a person has to look at this payment.
  exception: { type: note(Object.keys(paymentExceptions)) },
  operation: { type: operationSchema },
}, { ...documentOptions, optimisticConcurrency: true });

paymentSchema.pre("validate", function () {
  if (this.capturedMinor > this.amountMinor) this.invalidate("capturedMinor", "Capture cannot exceed the payment amount.");
  if (this.refundedMinor + this.refundPendingMinor > this.capturedMinor) this.invalidate("refundedMinor", "Refunds cannot exceed the captured amount.");
  if ((this.providerPaymentId || this.providerOrderId) && !this.providerAccount) {
    this.invalidate("providerAccount", "A provider payment needs an account scope.");
  }
});

const unique = (field) => ({ unique: true, partialFilterExpression: { [field]: { $type: "string" } } });
paymentSchema.index({ order: 1, attemptNumber: 1 }, { unique: true });
paymentSchema.index({ provider: 1, providerAccount: 1, providerPaymentId: 1 }, unique("providerPaymentId"));
paymentSchema.index({ provider: 1, providerAccount: 1, providerOrderId: 1 }, unique("providerOrderId"));
paymentSchema.index({ "operation.reference": 1 }, unique("operation.reference"));
paymentSchema.index({ status: 1, updatedAt: -1 });
paymentSchema.index({ method: 1, createdAt: -1, _id: -1 });
paymentSchema.index({ createdAt: -1, _id: -1 });
paymentSchema.index({ "exception.at": -1 }, { partialFilterExpression: { "exception.at": { $type: "date" } } });

export const Payment = model("Payment", paymentSchema);
