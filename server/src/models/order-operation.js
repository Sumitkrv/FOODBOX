import { model, Schema } from "mongoose";
import { digestPattern, reference, text } from "./schema-fields.js";

export const orderOperationKinds = Object.freeze(["PLACE", "PAY", "TRANSITION", "ISSUE", "CANCEL", "RESOLVE", "COLLECT"]);

// Proof that a change of an order was done. The same key with the same content returns the result
// again, and the same key with other content is refused. Written in the transaction of the change.
const operationSchema = new Schema({
  actor: { ...reference("User"), immutable: true },
  key: { ...text(100), immutable: true },
  kind: { type: String, enum: orderOperationKinds, required: true, immutable: true },
  order: { ...reference("Order"), immutable: true },
  fingerprint: { type: String, required: true, match: digestPattern, immutable: true },
  requestId: { ...text(64, false), immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

operationSchema.index({ actor: 1, key: 1 }, { unique: true });
operationSchema.index({ order: 1, createdAt: 1 });

export const OrderOperation = model("OrderOperation", operationSchema);
