import { model, Schema } from "mongoose";
import {
  catalogStatuses, maxAddOnQuantity, maxPhotos, maxPriceMinor, maxServings, lowestPrice,
} from "../utils/catalog-fields.js";
import {
  boundedArray, currency, documentOptions, embeddedOptions, integer, minorAmount, photo, reference, skuPattern, slug, text,
} from "./schema-fields.js";

// A serving size with its own price. The SKU is the stable variant ID that carts and orders keep.
// It has no stock of its own: what can be ordered follows from the ingredient batches.
const configurationSchema = new Schema({
  sku: { ...text(100), match: skuPattern },
  label: text(60),
  servings: integer(1, maxServings),
  priceMinor: integer(0, maxPriceMinor),
  compareAtMinor: integer(1, maxPriceMinor, false),
  enabled: { type: Boolean, default: true, required: true },
}, embeddedOptions);

// Which add-ons this product accepts. An empty `variants` list means every serving size.
const offerSchema = new Schema({
  addOn: reference("AddOn"),
  maxQuantity: integer(1, maxAddOnQuantity, false),
  variants: boundedArray({ ...text(100), match: skuPattern }, 0, 20),
}, embeddedOptions);

// Copied from the category, recipe, and ingredients so that search needs one collection.
// Only `refreshFacts` in services/catalog-facts.js writes them.
const factsSchema = new Schema({
  name: String,
  nameWords: [String],
  labelWords: [String],
  words: [String],
  categories: [String],
  diet: String,
  tags: [String],
  spice: Number,
  difficulty: String,
  minutes: Number,
  allergens: [String],
  allergensKnown: Boolean,
}, embeddedOptions);

// A product. How it is cooked and what it contains live in its recipe.
const mealKitSchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(120),
  shortDescription: text(200, false),
  description: text(2000, false),
  categories: boundedArray({ type: Schema.Types.ObjectId, ref: "Category" }, 0, 5),
  recipe: reference("Recipe", false),
  photos: boundedArray(photo(), 0, maxPhotos),
  currency: currency(),
  configurations: boundedArray(configurationSchema, 0, 20),
  addOns: boundedArray(offerSchema, 0, 25),
  featured: { type: Boolean, default: false, required: true },
  sortOrder: { ...integer(0, 10_000), default: 0 },
  status: { type: String, enum: catalogStatuses, default: "draft", required: true },
  publishedAt: Date,
  revision: { ...integer(1), default: 1 },
  createdBy: { ...reference("User", false), immutable: true },
  updatedBy: reference("User", false),
  catalogPriceMinor: { ...minorAmount(), default: 0 },
  ratingAverage: { type: Number, min: 0, max: 5, default: 0, required: true },
  ratingCount: { ...integer(0), default: 0 },
  facts: factsSchema,
}, { ...documentOptions, optimisticConcurrency: true });

const repeated = (values) => new Set(values.map(String)).size !== values.length;

mealKitSchema.pre("validate", function () {
  const variants = this.configurations ?? [];
  const skus = variants.map((variant) => variant?.sku);
  if (repeated(skus)) this.invalidate("configurations", "Variant IDs must be unique in a product.");
  if (repeated(variants.map((variant) => variant?.label?.toLowerCase()))) this.invalidate("configurations", "Give every serving size a different name.");
  if (variants.some((variant) => variant?.compareAtMinor && variant.compareAtMinor <= variant.priceMinor)) {
    this.invalidate("configurations", "A comparison price must be higher than the price.");
  }
  if (repeated(this.categories ?? [])) this.invalidate("categories", "List each category once.");
  if (repeated((this.addOns ?? []).map((offer) => offer?.addOn))) this.invalidate("addOns", "List each add-on once.");
  if (this.addOns?.some((offer) => offer?.variants?.some((sku) => !skus.includes(sku)))) {
    this.invalidate("addOns", "An add-on is limited to a serving size that does not exist.");
  }
  if (this.status === "published" && !variants.some((variant) => variant?.enabled)) {
    this.invalidate("configurations", "A published product needs an active serving size.");
  }
  this.catalogPriceMinor = lowestPrice(variants);
});

mealKitSchema.index({ slug: 1 }, { unique: true });
// Drafts can exist without serving sizes, so only real SKUs are compared.
mealKitSchema.index({ "configurations.sku": 1 }, {
  unique: true, name: "variant_sku_unique", partialFilterExpression: { "configurations.sku": { $type: "string" } },
});
mealKitSchema.index({ status: 1, "facts.words": 1 });
mealKitSchema.index({ status: 1, "facts.categories": 1 });
mealKitSchema.index({ status: 1, featured: -1, sortOrder: 1, slug: 1 });
mealKitSchema.index({ status: 1, "facts.minutes": 1, slug: 1 });
mealKitSchema.index({ status: 1, publishedAt: -1, slug: 1 });
mealKitSchema.index({ updatedAt: -1, _id: -1 });
mealKitSchema.index({ categories: 1 });
mealKitSchema.index({ recipe: 1 });
mealKitSchema.index({ "addOns.addOn": 1 });

export const MealKit = model("MealKit", mealKitSchema);
