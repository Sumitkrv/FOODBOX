import { model, Schema } from "mongoose";
import { maxCartBoxes } from "../utils/subscription-fields.js";
import { cartBoxSchema } from "./box.js";
import { maxCartLines } from "../utils/cart-fields.js";
import { maxAddOnQuantity, maxKitQuantity } from "../utils/catalog-fields.js";
import {
  boundedArray, currency, digestPattern, documentOptions, embeddedOptions, integer, minorAmount, reference, skuPattern, slug, text,
} from "./schema-fields.js";

const cartItemSchema = new Schema({
  mealKit: reference("MealKit"),
  configurationSku: { ...text(100), match: skuPattern },
  // How many of each add-on go into every kit on this line.
  addOns: boundedArray(new Schema({ code: slug(), quantity: integer(1, maxAddOnQuantity) }, embeddedOptions), 0, 25),
  // Written by carts from before Phase 5, which allowed one of each add-on. Read through `lineAddOns`.
  addOnCodes: { type: [slug()], default: undefined },
  quantity: integer(1, maxKitQuantity),
  // What the customer agreed to when choosing this line: the price per kit, and a fingerprint of what is
  // in it. They only point out a later change. The price that counts is always calculated again.
  seenUnitMinor: minorAmount(false),
  seenRevision: text(16, false),
  seenAt: Date,
  // The name at that time, to say which line it is after the product left the menu.
  name: text(120, false),
}, { strict: "throw", timestamps: true });

export const lineAddOns = ({ addOns, addOnCodes }) => addOns?.length
  ? addOns.map(({ code, quantity }) => ({ code, quantity }))
  : (addOnCodes ?? []).map((code) => ({ code, quantity: 1 }));

/** Two lines are the same only when the kit, the serving size, and every extra with its quantity agree. */
export const selectionKey = (item) => [
  item.mealKit, item.configurationSku, ...lineAddOns(item).map(({ code, quantity }) => `${code}*${quantity}`).sort(),
].join("|");

cartItemSchema.pre("validate", function () {
  const codes = lineAddOns(this).map(({ code }) => code);
  if (new Set(codes).size !== codes.length) this.invalidate("addOns", "Cart add-on codes must be unique.");
});

const cartSchema = new Schema({
  user: { ...reference("User", false), immutable: true },
  // Guests keep their cart in the browser since Phase 7. Older guest carts expire, or join the customer's cart at sign-in.
  guestTokenDigest: { type: String, match: digestPattern, select: false, immutable: true },
  guestExpiresAt: Date,
  status: { type: String, enum: ["active", "converted", "abandoned"], required: true, default: "active" },
  currency: currency(),
  items: boundedArray(cartItemSchema, 0, maxCartLines),
  boxes: boundedArray(cartBoxSchema, 0, maxCartBoxes),
  coupon: reference("Coupon", false),
  // When a change to this cart was last checked against the catalogue and the stock. Reading checks again.
  checkedAt: Date,
}, { ...documentOptions, optimisticConcurrency: true, versionKey: "version" });

cartSchema.pre("validate", function () {
  if (!this.isNew && !this.isSelected("guestTokenDigest")) return;
  if (Boolean(this.user) === Boolean(this.guestTokenDigest)) {
    this.invalidate("user", "A cart needs exactly one customer or guest owner.");
  }
});

cartSchema.pre("validate", function () {
  if (new Set(this.items.map(selectionKey)).size !== this.items.length) this.invalidate("items", "The same selection must be one line.");
});

for (const [field, type] of [["user", "objectId"], ["guestTokenDigest", "string"]]) {
  cartSchema.index({ [field]: 1 }, {
    unique: true,
    partialFilterExpression: { status: "active", [field]: { $type: type } },
  });
}
cartSchema.index({ user: 1, updatedAt: -1 });
cartSchema.index({ guestExpiresAt: 1 }, { expireAfterSeconds: 0 });

export const Cart = model("Cart", cartSchema);
