import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import { addressFields } from "./address.js";
import { itemSnapshotSchema, priceSnapshotSchema } from "./order-snapshots.js";
import { storedStatuses } from "./order-status.js";
import { boundedArray, documentOptions, embeddedOptions, reference, text } from "./schema-fields.js";

const snapshotPaths = ["address", "items", "pricing", "delivery"];
const historicalPaths = new Set([...snapshotPaths, "orderNumber", "user", "subscription", "cycle", "cycleKey", "createdAt", "checkoutQuote", "checkoutSession", "cart", "idempotencyKey", "paymentMethod", "confirmedAt", "reservation", "slotReservation", "couponRedemption"]);

function checkUpdate(update) {
  if (Array.isArray(update)) throw new Error("Order updates must use explicit field paths.");
  const paths = Object.entries(update ?? {}).flatMap(([operator, fields]) => {
    if (!operator.startsWith("$")) return [operator];
    if (operator === "$rename") return [...Object.keys(fields), ...Object.values(fields)];
    return Object.keys(fields);
  });
  if (paths.some((path) => historicalPaths.has(path.split(".")[0]))) {
    throw new Error("Order identity and snapshots are immutable.");
  }
}

const orderSchema = new Schema({
  orderNumber: {
    ...text(40),
    match: /^FBX-[A-F0-9]{32}$/,
    default: () => `FBX-${randomUUID().replaceAll("-", "").toUpperCase()}`,
    immutable: true,
  },
  user: { ...reference("User"), immutable: true },
  address: { type: new Schema(addressFields, embeddedOptions), required: true, immutable: true },
  items: { ...boundedArray(itemSnapshotSchema, 1, 50), immutable: true },
  pricing: { type: priceSnapshotSchema, required: true, immutable: true },
  // Orders from before Phase 8 came from a stored quote. Later ones come from a checkout session.
  checkoutQuote: { type: Schema.Types.ObjectId, immutable: true },
  checkoutSession: { ...reference("CheckoutSession", false), immutable: true },
  cart: { ...reference("Cart", false), immutable: true },
  idempotencyKey: { ...text(128, false), immutable: true },
  paymentMethod: { type: String, enum: ["cod", "online"], immutable: true },
  delivery: {
    type: new Schema({
      slot: reference("DeliverySlot"),
      label: text(100),
      startsAt: { type: Date, required: true },
      endsAt: { type: Date, required: true },
      date: text(10, false),
      zone: reference("DeliveryZone", false),
      zoneName: text(120, false),
    }, embeddedOptions),
    immutable: true,
  },
  subscription: { ...reference("Subscription", false), immutable: true },
  cycle: { ...reference("SubscriptionCycle", false), immutable: true },
  cycleKey: { ...text(80, false), immutable: true },
  status: {
    type: String,
    enum: storedStatuses,
    default: "pending_payment",
    required: true,
  },
  // Only orders from before Phase 9 have entries here. Later changes are in `OrderStatusHistory`.
  history: boundedArray(new Schema({
    status: { type: String, enum: storedStatuses, required: true },
    at: { type: Date, required: true },
    source: { type: String, enum: ["checkout", "customer", "admin", "system", "legacy"], required: true },
    actor: reference("User", false),
    reason: text(300, false),
  }, embeddedOptions), 0, 8),
  stockState: { type: String, enum: ["reserved", "released", "consumed"] },
  // The ingredients set aside for this order. Orders from before Phase 6 have none.
  reservation: { ...reference("InventoryReservation", false), immutable: true },
  // The place in the delivery slot. Orders from before Phase 8 have only the slot itself.
  slotReservation: { ...reference("SlotReservation", false), immutable: true },
  // The recorded use of a coupon. Orders from before Phase 7 have only the code in `pricing`.
  couponRedemption: { ...reference("CouponRedemption", false), immutable: true },
  paymentDueAt: Date,
  expiryRetryAt: Date,
  // Set once: by placement for cash on delivery, and by the verified payment for an online order.
  confirmedAt: { type: Date, immutable: (order) => Boolean(order.confirmedAt) },
  // When the ingredients left the shelf.
  issuedAt: Date,
  deliveredAt: Date,
  cancelledAt: Date,
  cancellation: { type: new Schema({ source: { type: String, enum: ["customer", "admin", "system"], required: true }, actor: reference("User", false), reason: text(300, false) }, embeddedOptions) },
  // Why fulfillment stopped. `message` is for staff: it may name a batch.
  exception: {
    type: new Schema({
      code: { type: String, enum: ["BATCH_BLOCKED", "OPERATIONAL"], required: true },
      message: text(300),
      from: { type: String, enum: storedStatuses, required: true },
      at: { type: Date, required: true },
    }, embeddedOptions),
  },
}, { ...documentOptions, optimisticConcurrency: true });

orderSchema.pre("validate", function () {
  const subtotal = this.items?.reduce((sum, line) => sum + line?.lineAmountMinor, 0);
  if (this.pricing && this.pricing.subtotalMinor !== subtotal) {
    this.invalidate("pricing.subtotalMinor", "Subtotal must equal the sum of the order lines.");
  }
  if (Boolean(this.subscription) !== Boolean(this.cycleKey)) {
    this.invalidate("cycleKey", "A recurring order needs both a subscription and a cycle key.");
  }
  if (!this.isNew) {
    for (const snapshot of snapshotPaths) {
      if (this.isModified(snapshot)) this.invalidate(snapshot, "Order snapshots cannot be modified.");
    }
  }
});

orderSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
  checkUpdate(this.getUpdate());
});

orderSchema.pre(["replaceOne", "findOneAndReplace"], function () {
  throw new Error("Existing orders cannot be replaced.");
});

orderSchema.pre("bulkWrite", function (operations) {
  for (const operation of operations) {
    if (operation.replaceOne) throw new Error("Existing orders cannot be replaced.");
    checkUpdate((operation.updateOne ?? operation.updateMany)?.update);
  }
});

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ user: 1, createdAt: -1, _id: -1 });
orderSchema.index({ "pricing.couponCode": 1, user: 1, status: 1 });
orderSchema.index({ checkoutQuote: 1 }, {
  unique: true,
  partialFilterExpression: { checkoutQuote: { $type: "objectId" } },
});
orderSchema.index({ checkoutSession: 1 }, {
  unique: true,
  partialFilterExpression: { checkoutSession: { $type: "objectId" } },
});
orderSchema.index({ user: 1, idempotencyKey: 1 }, {
  unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } },
});
orderSchema.index({ createdAt: -1, _id: -1 });
orderSchema.index({ status: 1, createdAt: -1, _id: -1 });
orderSchema.index({ status: 1, paymentDueAt: 1, _id: 1 }, { partialFilterExpression: { paymentDueAt: { $type: "date" } } });
orderSchema.index({ "items.mealKit": 1, status: 1 });
orderSchema.index({ "delivery.startsAt": 1, _id: 1 });
orderSchema.index({ "address.phone": 1, createdAt: -1 });
orderSchema.index({ reservation: 1 }, { partialFilterExpression: { reservation: { $type: "objectId" } } });
// One delivery of a subscription gives at most one confirmed order, whatever runs at the same time.
orderSchema.index({ cycle: 1 }, {
  unique: true,
  partialFilterExpression: { cycle: { $type: "objectId" }, confirmedAt: { $type: "date" } },
});
orderSchema.index({ subscription: 1, cycleKey: 1 }, {
  unique: true,
  partialFilterExpression: { subscription: { $type: "objectId" }, cycleKey: { $type: "string" } },
});

export const Order = model("Order", orderSchema);
