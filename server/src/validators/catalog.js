import { z } from "zod";
import { skuPattern, slugPattern } from "../models/schema-fields.js";
import {
  allergens, dietaryTags, dietTypes, difficulties, maxAddOnQuantity, maxKitQuantity, maxPriceMinor, maxServings,
} from "../utils/catalog-fields.js";

const slug = z.string().max(80).regex(slugPattern, "Expected a lowercase slug.");
const digits = (max, length) => z.string().regex(new RegExp(`^\\d{1,${length}}$`), "Expected a whole number.").transform(Number).pipe(z.number().max(max));
const flag = z.enum(["true", "false"]).transform((value) => value === "true");

/** A parameter that can be repeated, such as `diet=egg&diet=vegetarian`. Repeats of the same value count once. */
const many = (item, max) => z.union([item, z.array(item).min(1).max(max)]).transform((value) => [...new Set([value].flat())]).optional();

export const emptyQuery = z.strictObject({});
export const pageQuery = z.strictObject({
  cursor: slug.optional(), limit: z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().max(50)).default(20),
});
export const slugParams = z.strictObject({ slug });
export const reviewPageQuery = z.strictObject({ cursor: z.string().regex(/^[a-f0-9]{24}$/).optional() });

const searchText = z.string().trim().max(80);
export const productSorts = ["relevance", "featured", "price_asc", "price_desc", "cooking_time", "newest", "rating"];
export const productListQuery = z.strictObject({
  q: searchText.min(1).optional(),
  category: many(slug, 20),
  diet: many(z.enum(dietTypes.filter((type) => type !== "unspecified")), 3),
  preference: many(z.enum(dietaryTags), dietaryTags.length),
  excludeAllergen: many(z.enum(allergens), allergens.length),
  maxCookingMinutes: digits(480, 3).pipe(z.number().min(1)).optional(),
  spice: many(z.enum(["1", "2", "3", "4", "5"]).transform(Number), 5),
  difficulty: many(z.enum(difficulties), difficulties.length),
  servings: many(digits(maxServings, 2).pipe(z.number().min(1)), 10),
  minPriceMinor: digits(maxPriceMinor, 9).optional(),
  maxPriceMinor: digits(maxPriceMinor, 9).optional(),
  available: flag.optional(),
  featured: flag.optional(),
  minRating: z.string().regex(/^[1-5](?:\.\d)?$/).transform(Number).pipe(z.number().max(5)).optional(),
  sort: z.enum(productSorts).optional(),
  page: digits(10_000, 5).pipe(z.number().min(1)).default(1),
  limit: digits(48, 2).pipe(z.number().min(1)).default(12),
}).refine((filters) => filters.minPriceMinor === undefined || filters.maxPriceMinor === undefined ||
  filters.minPriceMinor <= filters.maxPriceMinor, { path: ["maxPriceMinor"], message: "Maximum price must be at least the minimum." });

export const suggestionQuery = z.strictObject({ q: searchText.min(2) });
export const relatedQuery = z.strictObject({ limit: digits(12, 2).pipe(z.number().min(1)).default(4) });

export const revision = z.string().regex(/^[a-f0-9]{16}$/);
const sku = z.string().max(100).regex(skuPattern);
export const extraList = (most = maxAddOnQuantity) => z.array(z.strictObject({ addOnId: slug, quantity: z.number().int().min(1).max(most) })).max(25)
  .refine((items) => new Set(items.map(({ addOnId }) => addOnId)).size === items.length, "List each add-on once.");
export const extras = extraList().default([]);
export const quoteBody = z.strictObject({
  variantId: sku,
  quantity: z.number().int().min(1).max(maxKitQuantity).default(1),
  addOns: extras,
  productRevision: revision,
});
// The revision is optional here: a stale price does not matter when only the stock is asked for.
export const availabilityBody = quoteBody.partial({ productRevision: true });
