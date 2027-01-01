import { model, Schema } from "mongoose";
import { maxAddOnQuantity, maxKitQuantity, maxServings } from "../utils/catalog-fields.js";
import { reservationStates } from "../utils/stock-fields.js";
import { baseUnits, maxMilli } from "../utils/units.js";
import { boundedArray, digestPattern, documentOptions, embeddedOptions, integer, reference, skuPattern, slug, text } from "./schema-fields.js";

const quantityMilli = () => integer(1, maxMilli);

// What was chosen, as it was at that moment.
const lineSchema = new Schema({
  mealKit: reference("MealKit"),
  slug: slug(),
  sku: { ...text(100), match: skuPattern },
  servings: integer(1, maxServings),
  quantity: integer(1, maxKitQuantity),
  addOns: boundedArray(new Schema({ code: slug(), quantity: integer(1, maxAddOnQuantity) }, embeddedOptions), 0, 25),
  recipe: reference("Recipe"),
  recipeRevision: integer(1),
  productRevision: integer(1),
}, embeddedOptions);

// Which part of which batch is set aside. Kept inside the reservation, because it never changes on its own.
const allocationSchema = new Schema({
  batch: reference("StockBatch"),
  ingredient: reference("Ingredient"),
  quantityMilli: quantityMilli(),
}, embeddedOptions);

const reservationSchema = new Schema({
  operationId: { ...text(128), immutable: true },
  fingerprint: { type: String, required: true, match: digestPattern, immutable: true },
  // The part of the program that asked, and the customer or order it is for.
  service: { ...text(40), immutable: true },
  owner: { ...reference("User", false), immutable: true },
  order: reference("Order", false),
  lines: { ...boundedArray(lineSchema, 1, 50), immutable: true },
  requirements: {
    ...boundedArray(new Schema({ ingredient: reference("Ingredient"), unit: { type: String, enum: baseUnits, required: true }, quantityMilli: quantityMilli() }, embeddedOptions), 1, 1000),
    immutable: true,
  },
  allocations: boundedArray(allocationSchema, 1, 2000),
  // The food must still be usable at this moment, such as the end of the delivery window.
  neededUntil: Date,
  state: { type: String, enum: reservationStates, required: true, default: "HELD" },
  expiresAt: { type: Date, required: true, immutable: true },
  committedAt: Date,
  releasedAt: Date,
  consumedAt: Date,
  // Why it was released, expired, or invalidated.
  reason: text(300, false),
  history: boundedArray(new Schema({
    state: { type: String, enum: reservationStates, required: true },
    at: { type: Date, required: true },
    operationId: text(200),
    actor: reference("User", false),
    service: text(40, false),
    reason: text(300, false),
  }, embeddedOptions), 0, 40),
}, { ...documentOptions, optimisticConcurrency: true });

reservationSchema.index({ operationId: 1 }, { unique: true });
reservationSchema.index({ state: 1, expiresAt: 1, _id: 1 });
reservationSchema.index({ "allocations.batch": 1, state: 1 });
reservationSchema.index({ state: 1, createdAt: -1, _id: -1 });
reservationSchema.index({ createdAt: -1, _id: -1 });
reservationSchema.index({ order: 1 }, { partialFilterExpression: { order: { $type: "objectId" } } });

export const InventoryReservation = model("InventoryReservation", reservationSchema);
