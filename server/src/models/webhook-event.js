import { model, Schema } from "mongoose";
import { digestPattern, embeddedOptions, integer, minorAmount, slug, text } from "./schema-fields.js";

// Only what the processing needs. The message itself is not kept: it can name the customer's email,
// phone number, and payment address.
const entitySchema = new Schema({
  providerOrderId: text(160, false),
  providerPaymentId: text(160, false),
  providerRefundId: text(160, false),
  amountMinor: minorAmount(false),
  currency: text(3, false),
  status: text(20, false),
  instrument: text(20, false),
  reference: text(40, false),
  errorCode: text(80, false),
  errorReason: text(120, false),
  createdAt: Date,
}, embeddedOptions);

const webhookSchema = new Schema({
  provider: { ...slug(40), immutable: true },
  eventId: { ...text(200), immutable: true },
  event: { ...text(80), immutable: true },
  bodyDigest: { type: String, required: true, match: digestPattern, immutable: true },
  payment: { type: entitySchema },
  refund: { type: entitySchema },
  // Only which subscription the message is about. Its state is read from the gateway.
  providerSubscriptionId: text(160, false),
  status: { type: String, enum: ["received", "processed", "ignored", "failed"], required: true, default: "received" },
  attempts: { ...integer(0), default: 0 },
  availableAt: Date,
  lastError: text(80, false),
  processedAt: Date,
  purgeAt: { type: Date, required: true },
}, { timestamps: true, strict: "throw" });

webhookSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookSchema.index({ availableAt: 1 }, { partialFilterExpression: { availableAt: { $type: "date" } } });
webhookSchema.index({ "payment.providerOrderId": 1, createdAt: -1 });
webhookSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const WebhookEvent = model("WebhookEvent", webhookSchema);
