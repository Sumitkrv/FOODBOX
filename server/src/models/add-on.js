import { model, Schema } from "mongoose";
import { baseUnits } from "../utils/units.js";
import { maxAddOnQuantity, maxPriceMinor } from "../utils/catalog-fields.js";
import {
  allergenCodes, boundedArray, currency, documentOptions, embeddedOptions, integer, nutritionFacts, photo, quantity, reference, slug, text,
} from "./schema-fields.js";

// The only source for an add-on's name and price. A product lists which add-ons it accepts.
// The slug is the public identifier that carts and orders keep.
const addOnSchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(120),
  description: text(500, false),
  photo: photo(),
  currency: currency(),
  priceMinor: integer(0, maxPriceMinor),
  minQuantity: { ...integer(1, maxAddOnQuantity), default: 1 },
  maxPerKit: { ...integer(1, maxAddOnQuantity), default: 1 },
  ingredients: boundedArray(new Schema({
    ingredient: reference("Ingredient"),
    amount: quantity(),
    unit: { type: String, enum: baseUnits, required: true },
  }, embeddedOptions), 0, 20),
  // Per unit of the add-on.
  nutrition: nutritionFacts(),
  allergenCodes: allergenCodes(),
  allergenReviewedAt: Date,
  active: { type: Boolean, required: true, default: true },
}, { ...documentOptions, optimisticConcurrency: true });

addOnSchema.pre("validate", function () {
  if (this.minQuantity > this.maxPerKit) this.invalidate("maxPerKit", "The largest quantity must be at least the smallest.");
});

addOnSchema.index({ slug: 1 }, { unique: true });
addOnSchema.index({ active: 1, name: 1 });
addOnSchema.index({ "ingredients.ingredient": 1 });

export const AddOn = model("AddOn", addOnSchema);
