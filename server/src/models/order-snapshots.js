import { Schema } from "mongoose";
import { maxAddOnQuantity } from "../utils/catalog-fields.js";
import { taxModes } from "../utils/delivery-fields.js";
import { boundedArray, currency, embeddedOptions, integer, minorAmount, reference, skuPattern, slug, text } from "./schema-fields.js";

// What was agreed at a moment. Checkouts and orders keep the same shape, and neither changes it later.

const addonSnapshotSchema = new Schema({
  code: slug(),
  name: text(120),
  unitAmountMinor: minorAmount(),
  // Per kit. Orders from before Phase 5 have no value here, which means one.
  quantity: integer(1, maxAddOnQuantity, false),
}, embeddedOptions);

export const itemSnapshotSchema = new Schema({
  mealKit: reference("MealKit"),
  slug: slug(),
  name: text(120),
  configurationSku: { ...text(100), match: skuPattern },
  configurationLabel: text(60, false),
  recipeVersion: integer(1),
  servings: integer(1, 20),
  quantity: integer(1, 25),
  baseUnitAmountMinor: minorAmount(),
  addOns: boundedArray(addonSnapshotSchema, 0, 25),
  lineAmountMinor: minorAmount(),
  // Missing on records from before Phase 9. `lineAmountMinor` is before the discount and added tax.
  recipe: reference("Recipe", false),
  // A fingerprint of what was in one kit, to say on a reorder that it changed.
  contentRevision: text(16, false),
  image: text(500, false),
  discountMinor: minorAmount(false),
  taxMinor: minorAmount(false),
  totalMinor: minorAmount(false),
  // Set on a meal that was bought as part of a box. Lines with the same `ref` are one box.
  box: {
    type: new Schema({
      ref: text(24), plan: reference("BoxPlan"), planName: text(80), planVersion: integer(1),
      menu: reference("WeeklyMenu"), menuVersion: integer(1),
    }, embeddedOptions),
  },
}, { strict: "throw" });

itemSnapshotSchema.pre("validate", function () {
  const addonCodes = this.addOns?.map((item) => item?.code) ?? [];
  if (new Set(addonCodes).size !== addonCodes.length) {
    this.invalidate("addOns", "Order add-on codes must be unique per line.");
  }
  const addonAmount = this.addOns?.reduce((sum, item) => sum + item?.unitAmountMinor * (item?.quantity ?? 1), 0) ?? 0;
  const expected = (this.baseUnitAmountMinor + addonAmount) * this.quantity;
  if (this.lineAmountMinor !== expected) {
    this.invalidate("lineAmountMinor", "Line amount must match the unit price, add-ons, and quantity.");
  }
  if (this.totalMinor !== undefined && this.totalMinor !== this.lineAmountMinor - (this.discountMinor ?? 0) + (this.taxMinor ?? 0)) {
    this.invalidate("totalMinor", "The line total must match its amount, discount, and tax.");
  }
});

export const priceSnapshotSchema = new Schema({
  currency: currency(),
  subtotalMinor: minorAmount(),
  discountMinor: minorAmount(),
  // Tax that was added to the prices. Zero when the prices contain it already.
  taxMinor: minorAmount(),
  deliveryMinor: minorAmount(),
  totalMinor: minorAmount(),
  couponCode: text(32, false),
  // Orders from before Phase 8 have neither.
  taxMode: { type: String, enum: taxModes },
  includedTaxMinor: minorAmount(false),
}, embeddedOptions);

priceSnapshotSchema.pre("validate", function () {
  if (this.discountMinor > this.subtotalMinor) {
    this.invalidate("discountMinor", "The discount cannot exceed the subtotal.");
  }
  if (this.totalMinor !== this.subtotalMinor - this.discountMinor + this.taxMinor + this.deliveryMinor) {
    this.invalidate("totalMinor", "Order total must match its price breakdown.");
  }
  if (this.taxMode === "inclusive" && this.taxMinor) this.invalidate("taxMinor", "Prices that include tax cannot have tax added.");
});
