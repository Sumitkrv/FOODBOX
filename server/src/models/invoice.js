import { model, Schema } from "mongoose";
import { reference, text } from "./schema-fields.js";

export const documentKinds = Object.freeze(["payment_receipt", "order_summary"]);

// The number and the date of a document that was issued, so that it reads the same every time.
const invoiceSchema = new Schema({
  order: reference("Order"),
  kind: { type: String, enum: documentKinds, required: true },
  number: text(40),
  issuedAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

invoiceSchema.index({ order: 1, kind: 1 }, { unique: true });
invoiceSchema.index({ number: 1 }, { unique: true });

export const Invoice = model("Invoice", invoiceSchema);
