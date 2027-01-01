import { model, Schema } from "mongoose";
import { isDay } from "../utils/india-time.js";
import { batchStatuses } from "../utils/stock-fields.js";
import { baseUnits, isCounted, maxMilli } from "../utils/units.js";
import { digestPattern, documentOptions, integer, reference, text } from "./schema-fields.js";

export const milli = (required = true) => ({ ...integer(0, maxMilli, required) });
const day = () => ({ ...text(10, false), validate: { validator: (value) => value === undefined || isDay(value), message: "Expected a calendar date." } });

// One delivery of one ingredient. These balances are the only place where stock is counted.
// Every change goes through services/stock-ledger.js, which writes the movement as well.
const stockBatchSchema = new Schema({
  // Made by FOODBOX and unique. A supplier's lot number can repeat, so it never identifies a batch.
  reference: { ...text(40), match: /^[A-Z0-9][A-Z0-9-]*$/, immutable: true },
  ingredient: { ...reference("Ingredient"), immutable: true },
  supplier: { ...reference("Supplier", false), immutable: true },
  lotNumber: { ...text(80, false), immutable: true },
  receiptReference: { ...text(80, false), immutable: true },
  operationId: { ...text(128), immutable: true },
  fingerprint: { type: String, required: true, match: digestPattern, immutable: true },
  unit: { type: String, enum: baseUnits, required: true, immutable: true },
  receivedMilli: { ...integer(1, maxMilli), immutable: true },
  onHandMilli: milli(),
  reservedMilli: { ...milli(), default: 0 },
  // What the whole received quantity cost. Missing means unknown, never free.
  costMinor: { ...integer(0, 100_000_000_000, false), immutable: true },
  receivedAt: { type: Date, required: true, immutable: true },
  manufacturedOn: { ...day(), immutable: true },
  // `expiresOn` is the date on the package. `expiresAt` is the first moment after it in India.
  expiresOn: { ...day(), immutable: true },
  expiresAt: { type: Date, immutable: true },
  storageLocation: text(80, false),
  note: text(500, false),
  status: { type: String, enum: batchStatuses, required: true, default: "AVAILABLE" },
  statusReason: text(300, false),
  statusChangedAt: Date,
  createdBy: { ...reference("User", false), immutable: true },
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });

stockBatchSchema.pre("validate", function () {
  if (this.reservedMilli > this.onHandMilli) this.invalidate("reservedMilli", "Reserved stock cannot exceed the stock on hand.");
  if (Boolean(this.expiresOn) !== Boolean(this.expiresAt)) this.invalidate("expiresAt", "The expiry date and time belong together.");
  if (isCounted(this.unit) && ["receivedMilli", "onHandMilli", "reservedMilli"].some((field) => this[field] % 1000)) {
    this.invalidate("onHandMilli", "Pieces and packs are whole.");
  }
});

stockBatchSchema.index({ reference: 1 }, { unique: true });
stockBatchSchema.index({ operationId: 1 }, { unique: true });
// First expired, first out. Empty and blocked batches are not in this index.
stockBatchSchema.index({ ingredient: 1, expiresAt: 1, receivedAt: 1, _id: 1 }, {
  name: "allocation_order", partialFilterExpression: { status: "AVAILABLE", onHandMilli: { $gt: 0 } },
});
stockBatchSchema.index({ ingredient: 1, receivedAt: -1, _id: -1 });
stockBatchSchema.index({ supplier: 1, receivedAt: -1, _id: -1 });
stockBatchSchema.index({ status: 1, expiresAt: 1, _id: 1 });
stockBatchSchema.index({ receivedAt: -1, _id: -1 });

export const StockBatch = model("StockBatch", stockBatchSchema);
