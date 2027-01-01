import { model, Schema } from "mongoose";
import { integer, text } from "./schema-fields.js";

// A check that still has to happen. It survives a restart, and only one server runs it at a time.
const jobSchema = new Schema({
  key: text(100),
  kind: { type: String, enum: ["payment", "refund"], required: true },
  target: { type: Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ["due", "done", "exhausted"], required: true, default: "due" },
  attempts: { ...integer(0), default: 0 },
  nextRunAt: { type: Date, required: true },
  leaseId: text(64, false),
  leaseUntil: Date,
  lastError: text(80, false),
}, { timestamps: true, strict: "throw" });

jobSchema.index({ key: 1 }, { unique: true });
jobSchema.index({ status: 1, nextRunAt: 1 });

export const PaymentJob = model("PaymentJob", jobSchema);
