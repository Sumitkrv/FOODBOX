import { model, Schema } from "mongoose";
import { slotReservationStates, unitsPerOrder } from "../utils/delivery-fields.js";
import { documentOptions, integer, reference, text } from "./schema-fields.js";

// One place in a delivery slot, held for a checkout and committed with its order. The record stays.
const reservationSchema = new Schema({
  checkout: { ...reference("CheckoutSession"), immutable: true },
  slot: { ...reference("DeliverySlot"), immutable: true },
  user: { ...reference("User"), immutable: true },
  units: { ...integer(1, unitsPerOrder), immutable: true },
  state: { type: String, enum: slotReservationStates, required: true, default: "HELD" },
  expiresAt: { type: Date, required: true, immutable: true },
  committedAt: Date,
  releasedAt: Date,
  order: reference("Order", false),
  reason: text(300, false),
}, { ...documentOptions, optimisticConcurrency: true });

reservationSchema.index({ checkout: 1 }, { unique: true });
reservationSchema.index({ slot: 1, state: 1 });

export const SlotReservation = model("SlotReservation", reservationSchema);
