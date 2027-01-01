import { model, Schema } from "mongoose";
import { checkoutEndings, checkoutStates } from "../utils/delivery-fields.js";
import { addressFields } from "./address.js";
import { itemSnapshotSchema, priceSnapshotSchema } from "./order-snapshots.js";
import { boundedArray, digestPattern, documentOptions, embeddedOptions, integer, reference, text } from "./schema-fields.js";

const revision = () => ({ ...text(64), match: /^[a-f0-9]{16,64}$/ });

// A checkout that a customer accepted, with everything it keeps reserved for a limited time. It is not an order.
const sessionSchema = new Schema({
  user: reference("User"),
  // A checkout comes from the cart, or from one delivery of a subscription.
  cart: reference("Cart", false),
  cartVersion: integer(0, undefined, false),
  subscription: reference("Subscription", false),
  cycle: reference("SubscriptionCycle", false),
  // "cart", or the ID of the cycle. A customer keeps at most one open checkout for each.
  holder: { type: String, required: true, default: "cart", maxlength: 24 },
  items: boundedArray(itemSnapshotSchema, 1, 50),
  address: { type: new Schema(addressFields, embeddedOptions), required: true },
  addressId: reference("Address"),
  addressVersion: integer(0),
  zone: reference("DeliveryZone"),
  slot: reference("DeliverySlot"),
  delivery: { type: new Schema({ date: text(10), startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true } }, embeddedOptions), required: true },
  pricing: { type: priceSnapshotSchema, required: true },
  // Which version of every record the amounts came from.
  revisions: {
    type: new Schema({
      products: boundedArray(new Schema({ productId: reference("MealKit"), revision: revision() }, embeddedOptions), 1, 50),
      coupon: integer(0, undefined, false), zone: integer(0), slot: integer(0), pricing: revision(),
    }, embeddedOptions),
    required: true,
  },
  coupon: reference("Coupon", false),
  inventoryReservation: reference("InventoryReservation"),
  slotReservation: reference("SlotReservation"),
  couponRedemption: reference("CouponRedemption", false),
  idempotencyKey: text(100),
  requestFingerprint: { type: String, required: true, match: digestPattern },
  fingerprint: { type: String, required: true, match: digestPattern },
  expiresAt: { type: Date, required: true },
  // Set when an online payment starts. From then on a change of the cart no longer ends the checkout.
  paymentStartedAt: Date,
  status: { type: String, enum: checkoutStates, required: true, default: "HELD" },
  endedAt: Date,
  cancelledAt: Date,
  endReason: { type: String, enum: Object.keys(checkoutEndings) },
  // The order that took the reservations over.
  order: reference("Order", false),
  // Set only when a checkout ended without an order. It contains an address that nobody needs any more.
  purgeAt: Date,
}, { ...documentOptions, optimisticConcurrency: true });

const changing = new Set(["paymentStartedAt", "status", "endedAt", "cancelledAt", "endReason", "order", "purgeAt", "updatedAt"]);
sessionSchema.pre("validate", function () {
  if (!this.isNew && this.directModifiedPaths().some((path) => !changing.has(path.split(".")[0]))) this.invalidate("status", "An accepted checkout cannot be edited.");
  if (Boolean(this.cart) === Boolean(this.cycle)) this.invalidate("cart", "A checkout comes from a cart or from a subscription delivery.");
  if (this.purgeAt && ["HELD", "CONSUMED"].includes(this.status)) this.invalidate("purgeAt", "This checkout is still needed.");
});

// One open checkout for the cart, and one for each delivery of a subscription.
sessionSchema.index({ user: 1, holder: 1 }, { unique: true, partialFilterExpression: { status: "HELD" } });
sessionSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
sessionSchema.index({ status: 1, expiresAt: 1, _id: 1 });
sessionSchema.index({ slot: 1, status: 1 });
sessionSchema.index({ zone: 1, status: 1 });
sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const CheckoutSession = model("CheckoutSession", sessionSchema);
