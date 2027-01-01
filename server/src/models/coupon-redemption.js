import { model, Schema } from "mongoose";
import { redemptionStates } from "../utils/cart-fields.js";
import { digestPattern, documentOptions, minorAmount, reference, text } from "./schema-fields.js";

// One use of a coupon. Only `services/coupons.js` writes it, for an order or a checkout that really exists.
const redemptionSchema = new Schema({
  coupon: { ...reference("Coupon"), immutable: true },
  user: { ...reference("User"), immutable: true },
  operationId: { ...text(128), immutable: true },
  fingerprint: { type: String, required: true, match: digestPattern, immutable: true },
  order: reference("Order", false),
  amountMinor: { ...minorAmount(), immutable: true },
  state: { type: String, enum: redemptionStates, required: true, default: "HELD" },
  heldAt: { type: Date, required: true, immutable: true },
  // A hold that is not confirmed by then stops counting on its own.
  expiresAt: { type: Date, required: true, immutable: true },
  confirmedAt: Date,
  releasedAt: Date,
  reason: text(300, false),
}, { ...documentOptions, optimisticConcurrency: true });

redemptionSchema.index({ operationId: 1 }, { unique: true });
redemptionSchema.index({ coupon: 1, user: 1, state: 1 });
redemptionSchema.index({ coupon: 1, state: 1, expiresAt: 1 });

export const CouponRedemption = model("CouponRedemption", redemptionSchema);
