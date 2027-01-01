import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import { isDay } from "../utils/india-time.js";
import { billingModes, frequencies, subscriptionStatuses } from "../utils/subscription-fields.js";
import { taxModes } from "../utils/delivery-fields.js";
import { boxMeals } from "./box.js";
import { itemSnapshotSchema } from "./order-snapshots.js";
import { boundedArray, documentOptions, embeddedOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const day = { ...text(10), validate: { validator: isDay, message: "Expected a calendar date." } };

// What one box costs under the agreement. With automatic payment it is the exact amount that is charged.
const agreementSchema = new Schema({
  currency: { type: String, enum: ["INR"], required: true },
  subtotalMinor: minorAmount(),
  // Already taken off `subtotalMinor`. Kept to explain the price.
  savingMinor: minorAmount(),
  deliveryMinor: minorAmount(),
  taxMinor: minorAmount(),
  deliveryTaxMinor: minorAmount(),
  totalMinor: minorAmount(),
  taxMode: { type: String, enum: taxModes, required: true },
  includedTaxMinor: minorAmount(false),
  // Which tax setting the amounts came from.
  taxRevision: text(16),
}, embeddedOptions);

// What the gateway was asked to do and has not been seen to do.
const pendingSchema = new Schema({
  type: { type: String, enum: ["PAUSE", "RESUME", "CANCEL"], required: true },
  requestedAt: { type: Date, required: true },
  previousStatus: { type: String, enum: subscriptionStatuses, required: true },
}, embeddedOptions);

const providerSchema = new Schema({
  name: text(40),
  account: text(20),
  planId: text(160, false),
  subscriptionId: text(160, false),
  // The gateway's own word for the state of its subscription.
  status: text(40, false),
  startAt: { type: Date, required: true },
  chargeAt: Date,
  totalCount: integer(1, 1200),
  paidCount: integer(0, 1200, false),
  // A page at the gateway where the customer can change the payment method.
  shortUrl: text(300, false),
  // The call that creates the subscription at the gateway, so that a lost answer can be looked up.
  leaseId: text(64, false),
  leaseUntil: Date,
  attempts: { ...integer(0), default: 0 },
  lastError: text(80, false),
}, embeddedOptions);

const subscriptionSchema = new Schema({
  reference: { ...text(20), match: /^SUB-[A-F0-9]{16}$/, immutable: true, default: () => `SUB-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}` },
  user: { ...reference("User"), immutable: true },
  billingMode: { type: String, enum: billingModes, required: true, immutable: true },
  status: { type: String, enum: subscriptionStatuses, required: true },
  plan: reference("BoxPlan"),
  // The version of the plan that the customer accepted. It changes only with a new consent.
  planVersion: integer(1),
  frequency: { type: String, enum: frequencies, required: true },
  servings: integer(1, 20),
  mealsPerBox: integer(1, 21),
  // The customer's usual box. It is used for a missed deadline only when `useDefaults` was agreed.
  meals: boxMeals(),
  useDefaults: { type: Boolean, default: false, required: true },
  // The lines of the first box as they were agreed, to record money that cannot be used.
  baselineItems: boundedArray(itemSnapshotSchema, 1, 50),
  address: reference("Address"),
  zone: reference("DeliveryZone"),
  // The start of the preferred delivery window, as a clock time in India.
  deliveryTime: { ...text(5), match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  // The first delivery that was agreed.
  startDate: { ...day, immutable: true },
  // Every date of the schedule follows from this one. It moves only when the customer changes how often.
  anchorDate: day,
  agreement: { type: agreementSchema, required: true },
  policyVersion: text(20),
  consentedAt: { type: Date, required: true },
  activatedAt: Date,
  pausedAt: Date,
  provider: { type: providerSchema },
  pending: { type: pendingSchema },
  cancellation: {
    type: new Schema({
      source: { type: String, enum: ["customer", "admin", "gateway", "system"], required: true },
      reason: text(300, false),
      requestedAt: { type: Date, required: true },
      effectiveAt: Date,
    }, embeddedOptions),
  },
  // Something the customer and the shop have to know, such as money to be returned.
  notice: { type: new Schema({ code: text(40), message: text(300), at: { type: Date, required: true } }, embeddedOptions) },
  // Serialises the handling of charges.
  billingLease: Date,
}, { ...documentOptions, optimisticConcurrency: true });

subscriptionSchema.pre("validate", function () {
  if (this.billingMode === "AUTO_RENEWAL" && !this.provider) this.invalidate("provider", "Automatic payment needs a gateway record.");
  if (this.billingMode === "MANUAL_RENEWAL" && this.provider) this.invalidate("provider", "Manual renewal has no gateway subscription.");
});

subscriptionSchema.index({ reference: 1 }, { unique: true });
subscriptionSchema.index({ user: 1, createdAt: -1 });
subscriptionSchema.index({ status: 1, createdAt: -1, _id: -1 });
subscriptionSchema.index({ address: 1, status: 1 });
subscriptionSchema.index({ "provider.name": 1, "provider.account": 1, "provider.subscriptionId": 1 }, {
  unique: true, partialFilterExpression: { "provider.subscriptionId": { $type: "string" } },
});

export const Subscription = model("Subscription", subscriptionSchema);
