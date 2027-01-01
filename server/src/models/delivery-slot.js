import { model, Schema } from "mongoose";
import { maxPriceMinor } from "../utils/catalog-fields.js";
import { maxSlotCapacity, recordStates } from "../utils/delivery-fields.js";
import { dayOf, isDay } from "../utils/india-time.js";
import { documentOptions, integer, reference } from "./schema-fields.js";

// One delivery window of one area on one date. Capacity counts orders. Only `services/slot-holds.js`
// changes the held and committed numbers, in the transaction of a checkout or an order.
const slotSchema = new Schema({
  // Only slots from before Phase 8 have no area. They are never offered.
  zone: reference("DeliveryZone", false),
  date: { type: String, required: true, validate: isDay },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  cutoffAt: { type: Date, required: true },
  capacity: integer(0, maxSlotCapacity),
  heldCapacity: { ...integer(0, maxSlotCapacity), default: 0 },
  committedCapacity: { ...integer(0, maxSlotCapacity), default: 0 },
  surchargeMinor: { ...integer(0, maxPriceMinor), default: 0 },
  status: { type: String, enum: recordStates, required: true, default: "active" },
}, { ...documentOptions, optimisticConcurrency: true });

slotSchema.pre("validate", function () {
  if (this.isNew && !this.zone) this.invalidate("zone", "Choose the delivery area.");
  if (this.endsAt <= this.startsAt) this.invalidate("endsAt", "The delivery window must end after it starts.");
  if (this.cutoffAt > this.startsAt) this.invalidate("cutoffAt", "Bookings must close before the delivery window starts.");
  if (this.startsAt && this.date !== dayOf(this.startsAt)) this.invalidate("date", "The date must be the day on which the window starts in India.");
  if (this.heldCapacity + this.committedCapacity > this.capacity) this.invalidate("capacity", "Capacity cannot be below the places that are already taken.");
});

// The same window cannot exist twice, however often slots are generated. Archived ones count too.
slotSchema.index({ zone: 1, startsAt: 1, endsAt: 1 }, { unique: true, partialFilterExpression: { zone: { $type: "objectId" } } });
slotSchema.index({ startsAt: 1, _id: 1 });

export const DeliverySlot = model("DeliverySlot", slotSchema);
