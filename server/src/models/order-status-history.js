import { model, Schema } from "mongoose";
import { orderEvents, storedStatuses } from "./order-status.js";
import { integer, reference, text } from "./schema-fields.js";

// What happened to an order, in order. A record is written in the same transaction as the change it
// describes and is never changed or removed. It is also the event that later phases read.
const historySchema = new Schema({
  order: reference("Order"),
  // 1 is the creation of the order.
  sequence: integer(1),
  event: { type: String, enum: orderEvents, required: true },
  // Missing on the record that created the order.
  from: { type: String, enum: storedStatuses },
  to: { type: String, enum: storedStatuses, required: true },
  at: { type: Date, required: true },
  source: { type: String, enum: ["checkout", "customer", "admin", "system"], required: true },
  actor: reference("User", false),
  actorRole: text(30, false),
  // The customer can read `reason`. `note` is for staff only.
  reason: text(300, false),
  note: text(300, false),
  operationId: text(200, false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

const refuse = () => { throw new Error("Order history is permanent. Add another event instead."); };
historySchema.pre("save", function () { if (!this.isNew) refuse(); });
historySchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
historySchema.pre(["updateOne", "deleteOne"], { document: true, query: false }, refuse);
historySchema.pre("bulkWrite", (operations) => { if (operations.some(({ insertOne }) => !insertOne)) refuse(); });

historySchema.index({ order: 1, sequence: 1 }, { unique: true });
historySchema.index({ event: 1, createdAt: 1, _id: 1 });

export const OrderStatusHistory = model("OrderStatusHistory", historySchema);
