import { model, Schema } from "mongoose";
import { frequencies, maxBoxMeals, planStatuses, pricingStrategies } from "../utils/subscription-fields.js";
import { boundedArray, documentOptions, embeddedOptions, integer, minorAmount, reference, slug, text } from "./schema-fields.js";

const pricingSchema = new Schema({
  strategy: { type: String, enum: pricingStrategies, required: true },
  // FIXED: one price for a number of meals and a serving size.
  fixed: boundedArray(new Schema({ meals: integer(1, maxBoxMeals), servings: integer(1, 20), priceMinor: minorAmount() }, embeddedOptions), 0, 100),
  // PER_MEAL: the price of one meal of a serving size.
  perMeal: boundedArray(new Schema({ servings: integer(1, 20), priceMinor: minorAmount() }, embeddedOptions), 0, 20),
  // PER_SERVING: a price for the box and one for every serving of every meal.
  baseMinor: minorAmount(false),
  perServingMinor: minorAmount(false),
}, embeddedOptions);

export const planContent = {
  name: text(80),
  description: text(600, false),
  image: text(500, false),
  minMeals: integer(1, maxBoxMeals),
  maxMeals: integer(1, maxBoxMeals),
  servings: boundedArray(integer(1, 20), 1, 10),
  // Empty lists allow everything.
  categories: boundedArray(reference("Category"), 0, 20),
  diets: boundedArray(text(30), 0, 5),
  maxPerRecipe: { ...integer(1, maxBoxMeals), default: 1 },
  allowAddOns: { type: Boolean, default: true, required: true },
  addOnCodes: boundedArray(slug(), 0, 25),
  pricing: { type: pricingSchema, required: true },
  freeDelivery: { type: Boolean, default: false, required: true },
  couponsAllowed: { type: Boolean, default: true, required: true },
  zones: boundedArray(reference("DeliveryZone"), 0, 100),
  subscriptionEligible: { type: Boolean, default: false, required: true },
  frequencies: boundedArray({ type: String, enum: frequencies }, 0, 3),
  // Taken off the box price of a subscription box.
  subscriptionDiscountBps: { ...integer(0, 9000), default: 0 },
  autoRenewEligible: { type: Boolean, default: false, required: true },
};

const planSchema = new Schema({
  code: { ...slug(), immutable: true },
  ...planContent,
  status: { type: String, enum: planStatuses, required: true, default: "DRAFT" },
  publishedVersion: { ...integer(0), default: 0 },
  unpublishedChanges: { type: Boolean, default: false, required: true },
  sortOrder: { ...integer(0, 10_000), default: 0 },
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });
planSchema.index({ code: 1 }, { unique: true });
planSchema.index({ status: 1, sortOrder: 1 });
export const BoxPlan = model("BoxPlan", planSchema);

// The terms that customers bought under. Subscriptions and orders point at one of these, forever.
const versionSchema = new Schema({
  plan: { ...reference("BoxPlan"), immutable: true },
  version: { ...integer(1), immutable: true },
  code: { ...slug(), immutable: true },
  ...Object.fromEntries(Object.entries(planContent).map(([name, field]) => [name, { ...field, immutable: true }])),
  effectiveAt: { type: Date, required: true, immutable: true },
  publishedBy: { ...reference("User", false), immutable: true },
}, documentOptions);
versionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], () => {
  throw new Error("A published plan version cannot be changed.");
});
versionSchema.pre("save", function () {
  if (!this.isNew) throw new Error("A published plan version cannot be changed.");
});
versionSchema.index({ plan: 1, version: 1 }, { unique: true });
export const BoxPlanVersion = model("BoxPlanVersion", versionSchema);
