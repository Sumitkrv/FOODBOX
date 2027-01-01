import { model, Schema } from "mongoose";
import { mergeProblems, mergeResults } from "../utils/cart-fields.js";
import { boundedArray, digestPattern, embeddedOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const resultSchema = new Schema({
  ref: text(64),
  result: { type: String, enum: mergeResults, required: true },
  code: { type: String, enum: mergeProblems },
  message: text(300, false),
  quantity: integer(1),
  // Only for a reorder, so that a repeated request can report the same again.
  name: text(120, false),
  added: integer(0, undefined, false),
  previousUnitMinor: minorAmount(false),
  unitMinor: minorAmount(false),
  recipeChanged: Boolean,
}, embeddedOptions);

// Proof that a request which adds to a cart was done. The same key can be sent again without adding twice.
const receiptSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  key: { ...text(100), immutable: true },
  kind: { type: String, enum: ["ADD", "MERGE", "REORDER", "BOX"], required: true, immutable: true },
  fingerprint: { type: String, required: true, match: digestPattern, immutable: true },
  results: boundedArray(resultSchema, 0, 50),
  expiresAt: { type: Date, required: true, immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });

receiptSchema.index({ user: 1, key: 1 }, { unique: true });
receiptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CartReceipt = model("CartReceipt", receiptSchema);
