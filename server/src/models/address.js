import { model, Schema } from "mongoose";
import { addressLabels } from "../utils/delivery-fields.js";
import { documentOptions, reference, text } from "./schema-fields.js";

export const addressFields = {
  recipientName: text(100),
  phone: { ...text(16), match: /^\+[1-9]\d{7,14}$/ },
  // House, flat, or building. Addresses from before Phase 8 have it inside the street line.
  building: text(120, false),
  line1: text(160),
  line2: text(160, false),
  locality: text(120, false),
  landmark: text(120, false),
  city: text(100),
  state: text(100),
  postalCode: { ...text(6), match: /^[1-9]\d{5}$/ },
  countryCode: { type: String, enum: ["IN"], default: "IN", required: true },
  deliveryInstructions: text(300, false),
};

const addressSchema = new Schema({
  ...addressFields,
  user: { ...reference("User"), immutable: true },
  // HOME, WORK, or OTHER with an own name. Older addresses have free text here until they are saved again.
  label: { type: String, enum: addressLabels },
  labelName: text(50, false),
  isDefault: { type: Boolean, default: false, required: true },
  archivedAt: Date,
}, { ...documentOptions, optimisticConcurrency: true });

addressSchema.pre("validate", function () {
  if (this.isDefault && this.archivedAt) this.invalidate("isDefault", "An archived address cannot be the default.");
});

addressSchema.index({ user: 1, createdAt: -1 });
addressSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });

export const Address = model("Address", addressSchema);
