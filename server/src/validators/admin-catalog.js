import { z } from "zod";
import { skuPattern, slugPattern } from "../models/schema-fields.js";
import {
  allergens, catalogStatuses, dietaryTags, dietTypes, cuisines, difficulties, maxAddOnQuantity, maxPhotos, maxPriceMinor, maxServings, nutrients,
} from "../utils/catalog-fields.js";
import { expiryPolicies } from "../utils/stock-fields.js";
import { baseUnits, units } from "../utils/units.js";

const text = (max) => z.string().trim().min(1).max(max);
const whole = (min, max) => z.number().int().min(min).max(max);
// Optional fields accept null, which clears a value that was saved before.
const clearable = (schema) => schema.nullable().optional();
const slug = text(80).regex(slugPattern, "Use lowercase letters, digits, and single hyphens.");
const sku = text(100).regex(skuPattern, "Use capital letters, digits, and single hyphens.");
const version = whole(0, Number.MAX_SAFE_INTEGER);
const price = whole(0, maxPriceMinor);
const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Choose a record from the list.");
const once = (schema) => schema.refine((items) => new Set(items).size === items.length, "Remove duplicate entries.");

const photo = z.strictObject({
  assetId: objectId.optional(),
  url: z.string().max(2048).regex(/^(?:\/(?!\/)|https:\/\/)[^\s\\]+$/, "Expected a website path or HTTPS address.").optional(),
  alt: z.string().trim().max(200).default(""),
}).refine(({ assetId, url }) => assetId || url, "Choose an image.");
const amount = z.number().min(0.001).max(100_000);
const nutrition = z.strictObject(Object.fromEntries(nutrients.map((name) => [name, z.number().min(0).max(100_000).optional()])));
const allergenFields = { allergenCodes: once(z.array(z.enum(allergens)).max(allergens.length)), allergensReviewed: z.boolean() };

export const idParams = z.strictObject({ id: objectId });
export const versionBody = z.strictObject({ version });

const count = (max) => z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.number().max(max));
const paging = { page: count(10_000).default(1), limit: count(100).default(25), q: z.string().trim().min(1).max(80).optional() };
export const recordListQuery = z.strictObject({ ...paging, state: z.enum(["active", "inactive", "archived"]).optional() });
export const productAdminQuery = z.strictObject({ ...paging, status: z.enum(catalogStatuses).optional(), category: objectId.optional() });

/** Creating needs every required field. Editing sends the version and only the fields that change. */
function forms(fields, required) {
  const partial = Object.fromEntries(Object.entries(fields).map(([name, schema]) => [name, required.includes(name) ? schema : schema.optional()]));
  return {
    create: z.strictObject({ slug, ...partial }),
    update: z.strictObject({ ...Object.fromEntries(Object.entries(fields).map(([name, schema]) => [name, schema.optional()])), version }),
  };
}

const archivable = z.enum(["active", "archived"]);
// In the base unit of the ingredient, such as 1500 for 1.5 kg.
const threshold = z.number().min(0).max(100_000_000);
export const categoryForms = forms({
  name: text(100), description: clearable(text(500)), icon: clearable(text(20)), photo: clearable(photo),
  sortOrder: whole(0, 10_000), featured: z.boolean(), state: z.enum(["active", "inactive"]),
}, ["name"]);

export const ingredientForms = forms({
  name: text(120), description: clearable(text(500)), baseUnit: z.enum(baseUnits), displayUnit: z.enum(Object.keys(units)), photo: clearable(photo),
  ...allergenFields, storageInstructions: clearable(text(500)), handlingRequirements: clearable(text(500)), sourceNote: clearable(text(300)),
  expiryPolicy: z.enum(expiryPolicies), expiryWarningDays: clearable(whole(1, 730)), lowStock: clearable(threshold), reorder: clearable(threshold), state: archivable,
}, ["name", "baseUnit"]);

export const supplierForms = forms({
  name: text(120), contactName: clearable(text(120)), email: clearable(z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.").max(254))),
  phone: clearable(text(30).regex(/^\+?[\d ()-]{6,29}$/, "Enter a phone number.")), address: clearable(text(500)), ingredientIds: once(z.array(objectId).max(300)),
  registrationReference: clearable(text(60)), notes: clearable(text(1000)), state: archivable,
}, ["name"]);

const line = { ingredientId: objectId, amount, unit: z.enum(Object.keys(units)) };
export const addOnForms = forms({
  name: text(120), description: clearable(text(500)), photo: clearable(photo), priceMinor: price,
  minQuantity: whole(1, maxAddOnQuantity), maxPerKit: whole(1, maxAddOnQuantity), ingredients: z.array(z.strictObject(line)).max(20),
  nutrition, ...allergenFields, state: archivable,
}, ["name", "priceMinor"]);

export const recipeForms = forms({
  name: text(120), description: clearable(text(2000)), servings: whole(1, maxServings),
  ingredients: z.array(z.strictObject({ ...line, note: text(200).optional(), scaling: z.enum(["linear", "fixed"]).default("linear") })).min(1).max(80),
  steps: z.array(z.strictObject({ text: text(1000), photo: photo.optional(), minutes: whole(1, 480).optional(), note: text(300).optional() })).min(1).max(40),
  equipment: z.array(text(80)).max(20), prepMinutes: clearable(whole(0, 480)), cookMinutes: whole(1, 480), difficulty: clearable(z.enum(difficulties)), cuisine: clearable(z.enum(cuisines)),
  spiceLevel: whole(1, 5), dietType: z.enum(dietTypes), dietaryTags: once(z.array(z.enum(dietaryTags)).max(dietaryTags.length)),
  nutrition, ...allergenFields, crossContactNote: clearable(text(300)),
  storageInstructions: clearable(text(500)), shelfLifeDays: clearable(whole(1, 730)), state: archivable,
}, ["name", "servings", "ingredients", "steps", "cookMinutes", "spiceLevel"]);

// These words are part of the public address of other pages.
const reserved = ["suggestions", "collections"];
export const productForms = forms({
  name: text(120), shortDescription: clearable(text(200)), description: clearable(text(2000)),
  categoryIds: once(z.array(objectId).max(5)), recipeId: clearable(objectId), photos: z.array(photo).max(maxPhotos),
  variants: z.array(z.strictObject({
    id: sku.optional(), label: text(60), servings: whole(1, maxServings), priceMinor: price, compareAtMinor: clearable(whole(1, maxPriceMinor)), enabled: z.boolean(),
  })).max(20),
  addOns: z.array(z.strictObject({ addOnId: objectId, maxQuantity: clearable(whole(1, maxAddOnQuantity)), variants: once(z.array(sku).max(20)).default([]) })).max(25),
  featured: z.boolean(), sortOrder: whole(0, 10_000),
}, ["name"]);
productForms.create = productForms.create.refine((form) => !reserved.includes(form.slug), { path: ["slug"], message: "This address name is reserved." });

export const reorderBody = z.strictObject({ items: z.array(z.strictObject({ id: objectId, version })).min(1).max(100) });
export const mediaQuery = z.strictObject({ name: text(200), alt: z.string().trim().max(200).optional() });

export const reviewBody = z.strictObject({
  orderNumber: z.string().regex(/^FBX-[A-F0-9]{32}$/),
  orderItemId: objectId,
  rating: whole(1, 5),
  title: text(120).optional(),
  body: text(2000),
});
export const reviewStatusBody = z.strictObject({ status: z.enum(["published", "rejected"]) });
export const reviewListQuery = z.strictObject({
  status: z.enum(["pending", "published", "rejected"]).default("pending"),
  cursor: objectId.optional(),
});
