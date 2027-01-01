import { model, Schema } from "mongoose";
import { isDay } from "../utils/india-time.js";
import { billingModes, cycleReasons, cycleStatuses } from "../utils/subscription-fields.js";
import { boxMeals } from "./box.js";
import { itemSnapshotSchema, priceSnapshotSchema } from "./order-snapshots.js";
import { boundedArray, documentOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const day = { ...text(10), validate: { validator: isDay, message: "Expected a calendar date." } };
const appendOnly = (schema, name) => {
  schema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], () => {
    throw new Error(`${name} cannot be changed or deleted.`);
  });
  schema.pre("save", function () {
    if (!this.isNew) throw new Error(`${name} cannot be changed or deleted.`);
  });
};

/* ---------- One delivery of a subscription ---------- */

const cycleSchema = new Schema({
  subscription: { ...reference("Subscription"), immutable: true },
  user: { ...reference("User"), immutable: true },
  // The occurrence in the schedule when the cycle was made. The date identifies the cycle.
  number: { ...integer(0), immutable: true },
  date: { ...day, immutable: true },
  status: { type: String, enum: cycleStatuses, required: true, default: "UPCOMING" },
  menu: reference("WeeklyMenu", false),
  menuVersion: integer(1, undefined, false),
  deadline: Date,
  // The delivery window, once one is known.
  slot: reference("DeliverySlot", false),
  startsAt: Date,
  endsAt: Date,
  // The customer's choice for this box. Empty until one is made.
  meals: boxMeals(0),
  selectionSource: { type: String, enum: ["CUSTOMER", "DEFAULT"] },
  selectedAt: Date,
  // What was locked in, and what it costs.
  items: boundedArray(itemSnapshotSchema, 0, 50),
  pricing: { type: priceSnapshotSchema },
  checkoutSession: reference("CheckoutSession", false),
  order: reference("Order", false),
  payment: reference("Payment", false),
  // The gateway's invoice and payment for an automatic charge.
  providerInvoiceId: text(160, false),
  providerPaymentId: text(160, false),
  reason: { type: String, enum: Object.keys(cycleReasons) },
}, { ...documentOptions, optimisticConcurrency: true });
cycleSchema.index({ subscription: 1, date: 1 }, { unique: true });
cycleSchema.index({ status: 1, date: 1 });
cycleSchema.index({ date: 1, status: 1 });
cycleSchema.index({ user: 1, date: 1 });
cycleSchema.index({ providerPaymentId: 1 }, { unique: true, partialFilterExpression: { providerPaymentId: { $type: "string" } } });
export const SubscriptionCycle = model("SubscriptionCycle", cycleSchema);

/* ---------- What the customer agreed to ---------- */

const consentSchema = new Schema({
  subscription: { ...reference("Subscription"), immutable: true },
  user: { ...reference("User"), immutable: true },
  kind: { type: String, enum: ["ENROLL", "PLAN_CHANGE"], required: true },
  billingMode: { type: String, enum: billingModes, required: true },
  policyVersion: text(20),
  plan: reference("BoxPlan"),
  planVersion: integer(1),
  amountMinor: minorAmount(),
  frequency: text(20),
  startDate: day,
  firstChargeAt: Date,
  totalCount: integer(1, 1200, false),
  // The exact sentences that were shown.
  terms: boundedArray(text(400), 1, 20),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
appendOnly(consentSchema, "A consent record");
consentSchema.index({ subscription: 1, createdAt: 1 });
export const SubscriptionConsent = model("SubscriptionConsent", consentSchema);

const eventSchema = new Schema({
  subscription: { ...reference("Subscription"), immutable: true },
  cycle: reference("SubscriptionCycle", false),
  type: text(60),
  source: { type: String, enum: ["customer", "admin", "system", "gateway"], required: true },
  actor: reference("User", false),
  note: text(300, false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
appendOnly(eventSchema, "Subscription history");
eventSchema.index({ subscription: 1, createdAt: -1, _id: -1 });
eventSchema.index({ type: 1, createdAt: -1 });
export const SubscriptionEvent = model("SubscriptionEvent", eventSchema);

/* ---------- Requests that happen once ---------- */

const operationSchema = new Schema({
  actor: reference("User"),
  key: text(100),
  kind: text(30),
  fingerprint: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  subscription: reference("Subscription"),
  cycle: reference("SubscriptionCycle", false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
operationSchema.index({ actor: 1, key: 1 }, { unique: true });
export const SubscriptionOperation = model("SubscriptionOperation", operationSchema);

/* ---------- Durable background work ---------- */

// One job per subscription. A worker leases it, so that two servers never work on the same one.
const jobSchema = new Schema({
  subscription: reference("Subscription"),
  status: { type: String, enum: ["due", "done", "exhausted"], required: true, default: "due" },
  nextRunAt: { type: Date, required: true },
  attempts: { ...integer(0), default: 0 },
  leaseId: text(64, false),
  leaseUntil: Date,
  lastError: text(80, false),
}, documentOptions);
jobSchema.index({ subscription: 1 }, { unique: true });
jobSchema.index({ status: 1, nextRunAt: 1, _id: 1 });
export const SubscriptionJob = model("SubscriptionJob", jobSchema);

/* ---------- Billing plans at the gateway ---------- */

// The gateway keeps plans for ever and cannot change them, so one is made once and used again.
const providerPlanSchema = new Schema({
  provider: text(40),
  account: text(20),
  period: { type: String, enum: ["weekly", "monthly"], required: true },
  interval: integer(1, 12),
  amountMinor: minorAmount(),
  currency: { type: String, enum: ["INR"], required: true },
  providerPlanId: text(160),
}, documentOptions);
providerPlanSchema.index({ provider: 1, account: 1, period: 1, interval: 1, amountMinor: 1, currency: 1 }, { unique: true });
export const ProviderPlan = model("ProviderPlan", providerPlanSchema);
