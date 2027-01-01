import { model, Schema } from "mongoose";
import { integer, minorAmount, reference, text } from "./schema-fields.js";

export const paymentEventSources = Object.freeze(["checkout", "verification", "webhook", "reconciliation", "admin", "customer", "system"]);

// What happened to the money of an order, in order. Written with the change and never edited.
const eventSchema = new Schema({
  payment: reference("Payment"),
  order: reference("Order"),
  sequence: integer(1),
  type: text(40),
  from: text(40, false),
  to: text(40),
  amountMinor: minorAmount(false),
  source: { type: String, enum: paymentEventSources, required: true },
  actor: reference("User", false),
  providerPaymentId: text(160, false),
  providerRefundId: text(160, false),
  note: text(300, false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

const refuse = () => { throw new Error("Payment history is permanent. Add another event instead."); };
eventSchema.pre("save", function () { if (!this.isNew) refuse(); });
eventSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
eventSchema.pre(["updateOne", "deleteOne"], { document: true, query: false }, refuse);
eventSchema.pre("bulkWrite", (operations) => { if (operations.some(({ insertOne }) => !insertOne)) refuse(); });

eventSchema.index({ payment: 1, sequence: 1 }, { unique: true });

export const PaymentEvent = model("PaymentEvent", eventSchema);
