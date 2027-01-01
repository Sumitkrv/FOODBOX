import { model, Schema } from "mongoose";
import { maxPriceMinor } from "../utils/catalog-fields.js";
import { maxClosedDates, maxZonePins, postalCodePattern, recordStates, weekdays } from "../utils/delivery-fields.js";
import { isDay } from "../utils/india-time.js";
import { boundedArray, documentOptions, integer, reference, text } from "./schema-fields.js";

const once = (list) => ({ ...list, validate: { ...list.validate, validator: (values) => list.validate.validator(values) && new Set(values).size === values.length } });

// An area that FOODBOX delivers to, set up by an administrator. Nothing else decides about a PIN code.
const zoneSchema = new Schema({
  name: text(120),
  postalCodes: once(boundedArray({ type: String, match: postalCodePattern }, 1, maxZonePins)),
  city: text(100, false),
  stateName: text(100, false),
  status: { type: String, enum: recordStates, required: true, default: "inactive" },
  baseFeeMinor: integer(0, maxPriceMinor),
  // Both amounts are compared with the meal kits before a coupon.
  minimumSubtotalMinor: { ...integer(0, maxPriceMinor), default: 0 },
  freeDeliveryFromMinor: integer(1, maxPriceMinor, false),
  leadTimeMinutes: integer(0, 7 * 24 * 60),
  deliveryDays: once(boundedArray({ type: String, enum: weekdays }, 1, 7)),
  closedDates: once(boundedArray({ type: String, validate: isDay }, 0, maxClosedDates)),
  // A pause is a short operating problem. The area stays known, and customers read the note.
  paused: { type: Boolean, required: true, default: false },
  // An area can take online payment only. Cash on delivery also needs the shop-wide setting.
  codAvailable: { type: Boolean, required: true, default: true },
  pauseNote: text(200, false),
  createdBy: reference("User", false),
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });

// The database itself refuses a PIN code in two active areas, so there is never a question which one counts.
zoneSchema.index({ postalCodes: 1 }, { unique: true, partialFilterExpression: { status: "active" } });
zoneSchema.index({ status: 1, name: 1, _id: 1 });

export const DeliveryZone = model("DeliveryZone", zoneSchema);
