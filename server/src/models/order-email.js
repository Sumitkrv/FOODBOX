import { model, Schema } from "mongoose";
import { documentOptions, integer, reference, text } from "./schema-fields.js";
import { storedStatuses } from "./order-status.js";

const schema = new Schema({
  order: { ...reference("Order"), immutable: true },
  status: { type: String, enum: storedStatuses, required: true, immutable: true },
  availableAt: { type: Date, required: true, default: Date.now },
  attempts: { ...integer(0), default: 0 },
  claim: text(36, false),
  sentAt: Date,
}, documentOptions);

schema.index({ order: 1, status: 1 }, { unique: true });
schema.index({ availableAt: 1, _id: 1 }, { partialFilterExpression: { availableAt: { $type: "date" } } });
export const OrderEmail = model("OrderEmail", schema);
