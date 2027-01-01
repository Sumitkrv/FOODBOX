import { model, Schema } from "mongoose";
import { currency, documentOptions, integer, minorAmount, slug, text } from "./schema-fields.js";

const planSchema = new Schema({
  code: { ...slug(), immutable: true },
  version: { ...integer(1), immutable: true },
  name: text(120),
  description: text(1000),
  status: { type: String, enum: ["draft", "published", "retired"], default: "draft", required: true },
  servingsPerMeal: integer(1, 20),
  mealsPerBox: integer(1, 20),
  intervalWeeks: integer(1, 12),
  selectionCutoffHours: integer(1, 168),
  priceMinor: minorAmount(),
  currency: currency(),
}, documentOptions);

planSchema.index({ code: 1, version: 1 }, { unique: true });
planSchema.index({ code: 1 }, {
  unique: true,
  partialFilterExpression: { status: "published" },
});
planSchema.index({ status: 1, code: 1 });

export const SubscriptionPlan = model("SubscriptionPlan", planSchema);
