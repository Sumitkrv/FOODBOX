import { model, Schema } from "mongoose";
import { alertStates, alertTypes } from "../utils/stock-fields.js";
import { documentOptions, reference, text } from "./schema-fields.js";
import { milli } from "./stock-batch.js";

// A condition that somebody should look at. It is worked out from the batches and closes itself
// when the condition ends. The numbers are those of the last check.
const alertSchema = new Schema({
  // Names the condition, such as "LOW_STOCK:<ingredient>". Only one open alert may have it.
  key: { ...text(80), immutable: true },
  type: { type: String, enum: alertTypes, required: true, immutable: true },
  ingredient: { ...reference("Ingredient"), immutable: true },
  batch: { ...reference("StockBatch", false), immutable: true },
  state: { type: String, enum: alertStates, required: true, default: "ACTIVE" },
  open: { type: Boolean, required: true, default: true },
  quantityMilli: milli(),
  thresholdMilli: milli(false),
  expiresAt: Date,
  checkedAt: { type: Date, required: true },
  acknowledgedAt: Date,
  acknowledgedBy: reference("User", false),
  resolvedAt: Date,
}, documentOptions);

alertSchema.index({ key: 1 }, { unique: true, name: "one_open_alert", partialFilterExpression: { open: true } });
alertSchema.index({ open: 1, type: 1, createdAt: -1, _id: -1 });
alertSchema.index({ state: 1, createdAt: -1, _id: -1 });
alertSchema.index({ ingredient: 1, createdAt: -1 });

export const InventoryAlert = model("InventoryAlert", alertSchema);
