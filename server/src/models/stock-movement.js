import { model, Schema } from "mongoose";
import { movementTypes, wasteReasons } from "../utils/stock-fields.js";
import { baseUnits, maxMilli } from "../utils/units.js";
import { digestPattern, integer, minorAmount, reference, text } from "./schema-fields.js";
import { milli } from "./stock-batch.js";

// The stock ledger. A line is written in the same transaction as the balance it explains and is
// never changed afterwards. A mistake is corrected with another movement.
const stockMovementSchema = new Schema({
  type: { type: String, enum: movementTypes, required: true },
  ingredient: reference("Ingredient"),
  batch: reference("StockBatch"),
  unit: { type: String, enum: baseUnits, required: true },
  onHandDeltaMilli: integer(-maxMilli, maxMilli),
  reservedDeltaMilli: integer(-maxMilli, maxMilli),
  onHandBeforeMilli: milli(),
  onHandAfterMilli: milli(),
  reservedBeforeMilli: milli(),
  reservedAfterMilli: milli(),
  reservation: reference("InventoryReservation", false),
  operationId: text(200),
  // Proves that a repeated request of an administrator asks for the same thing.
  fingerprint: { type: String, match: digestPattern },
  // A person, or the part of the program that acted without one.
  actor: reference("User", false),
  service: text(40, false),
  reason: text(300, false),
  wasteReason: { type: String, enum: wasteReasons },
  // Purchase cost of what was wasted. Missing when the cost of the batch is not known.
  wasteCostMinor: minorAmount(false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });

stockMovementSchema.pre("validate", function () {
  if (this.onHandBeforeMilli + this.onHandDeltaMilli !== this.onHandAfterMilli || this.reservedBeforeMilli + this.reservedDeltaMilli !== this.reservedAfterMilli) {
    this.invalidate("onHandAfterMilli", "The balance after a movement must equal the balance before it plus the change.");
  }
  if (this.reservedAfterMilli > this.onHandAfterMilli) this.invalidate("reservedAfterMilli", "Reserved stock cannot exceed the stock on hand.");
  if (!this.actor && !this.service) this.invalidate("actor", "Name the person or the service that caused this movement.");
});

const refuse = () => { throw new Error("Stock movements are permanent. Record another movement instead."); };
stockMovementSchema.pre("save", function () { if (!this.isNew) refuse(); });
stockMovementSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
stockMovementSchema.pre(["updateOne", "deleteOne"], { document: true, query: false }, refuse);
stockMovementSchema.pre("bulkWrite", (operations) => { if (operations.some(({ insertOne }) => !insertOne)) refuse(); });

// One operation moves a batch once. A repeated operation therefore cannot count twice.
stockMovementSchema.index({ operationId: 1, batch: 1 }, { unique: true });
stockMovementSchema.index({ batch: 1, createdAt: -1, _id: -1 });
stockMovementSchema.index({ ingredient: 1, createdAt: -1, _id: -1 });
stockMovementSchema.index({ createdAt: -1, _id: -1 });
stockMovementSchema.index({ type: 1, createdAt: -1, _id: -1 });
stockMovementSchema.index({ reservation: 1, createdAt: 1 }, { partialFilterExpression: { reservation: { $type: "objectId" } } });

export const StockMovement = model("StockMovement", stockMovementSchema);
