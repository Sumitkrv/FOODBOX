import { model, Schema } from "mongoose";
import { boundedArray, documentOptions, slug, text } from "./schema-fields.js";

// Who delivered a batch. Contact details are private: only admin routes read this collection.
const supplierSchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(120),
  contactName: text(120, false),
  email: { ...text(254, false), lowercase: true },
  phone: text(30, false),
  address: text(500, false),
  // What this supplier normally delivers. A receipt may still name another ingredient.
  ingredients: boundedArray({ type: Schema.Types.ObjectId, ref: "Ingredient" }, 0, 300),
  registrationReference: text(60, false),
  notes: text(1000, false),
  active: { type: Boolean, required: true, default: true },
}, { ...documentOptions, optimisticConcurrency: true });

supplierSchema.pre("validate", function () {
  const ids = (this.ingredients ?? []).map(String);
  if (new Set(ids).size !== ids.length) this.invalidate("ingredients", "List each ingredient once.");
});

supplierSchema.index({ slug: 1 }, { unique: true });
supplierSchema.index({ active: 1, name: 1 });
supplierSchema.index({ ingredients: 1 });

export const Supplier = model("Supplier", supplierSchema);
