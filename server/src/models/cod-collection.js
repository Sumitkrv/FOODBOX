import { model, Schema } from "mongoose";
import { minorAmount, reference, text } from "./schema-fields.js";

// Proof that cash was received for an order. It is written once and never changed.
const collectionSchema = new Schema({
  order: reference("Order"),
  payment: reference("Payment"),
  amountMinor: minorAmount(),
  collectedBy: reference("User"),
  collectedAt: { type: Date, required: true },
  // A receipt book or voucher number, when the collector has one.
  reference: text(120, false),
  note: text(300, false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

const refuse = () => { throw new Error("A cash collection record cannot be changed. Record a refund instead."); };
collectionSchema.pre("save", function () { if (!this.isNew) refuse(); });
collectionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);

collectionSchema.index({ order: 1 }, { unique: true });
collectionSchema.index({ payment: 1 }, { unique: true });
collectionSchema.index({ collectedBy: 1, collectedAt: -1 });

export const CodCollection = model("CodCollection", collectionSchema);
