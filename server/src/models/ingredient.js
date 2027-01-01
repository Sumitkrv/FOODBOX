import { model, Schema } from "mongoose";
import { expiryPolicies } from "../utils/stock-fields.js";
import { baseUnits, units } from "../utils/units.js";
import { allergenCodes, documentOptions, integer, photo, slug, text } from "./schema-fields.js";
import { milli } from "./stock-batch.js";

// Describes an ingredient and how its stock is watched. How much there is belongs to the stock batches.
const ingredientSchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(120),
  description: text(500, false),
  baseUnit: { type: String, enum: baseUnits, required: true },
  displayUnit: { type: String, enum: Object.keys(units), required: true },
  photo: photo(),
  allergenCodes: allergenCodes(),
  allergenReviewedAt: Date,
  storageInstructions: text(500, false),
  handlingRequirements: text(500, false),
  // Where the facts above come from, such as a supplier document. Staff only.
  sourceNote: text(300, false),
  // "tracked" needs an expiry date on every batch before it can be used. "non-expiring" must have a source.
  expiryPolicy: { type: String, enum: expiryPolicies, required: true, default: "tracked" },
  // Without a value there is no warning. FOODBOX does not guess what is normal for an ingredient.
  lowStockMilli: milli(false),
  reorderMilli: milli(false),
  expiryWarningDays: integer(1, 730, false),
  active: { type: Boolean, required: true, default: true },
}, { ...documentOptions, optimisticConcurrency: true });

ingredientSchema.pre("validate", function () {
  this.displayUnit ??= this.baseUnit;
  if (this.displayUnit && units[this.displayUnit]?.base !== this.baseUnit) {
    this.invalidate("displayUnit", "The display unit must measure the same thing as the base unit.");
  }
  if (this.expiryPolicy === "non-expiring" && !this.sourceNote) {
    this.invalidate("sourceNote", "Name the document or supplier that says this ingredient does not expire.");
  }
  if (this.reorderMilli !== undefined && this.lowStockMilli !== undefined && this.reorderMilli < this.lowStockMilli) {
    this.invalidate("reorderMilli", "Reorder at the low-stock level or before it.");
  }
});

ingredientSchema.index({ slug: 1 }, { unique: true });
ingredientSchema.index({ active: 1, name: 1 });

export const Ingredient = model("Ingredient", ingredientSchema);
