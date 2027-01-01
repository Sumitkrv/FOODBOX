import { z } from "zod";
import { skuPattern } from "../models/schema-fields.js";
import { couponPhases, maxCartLines } from "../utils/cart-fields.js";
import { maxKitQuantity } from "../utils/catalog-fields.js";
import { extraList, extras, revision } from "./catalog.js";

const text = (length) => z.string().trim().min(1).max(length);
export const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid record ID.");
const quantity = z.number().int().min(1).max(maxKitQuantity);
const major = z.number().int().min(0).max(100000000);
const version = z.number().int().nonnegative();
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
export const noFields = z.strictObject({});
export const params = z.strictObject({ id });
const variantId = text(100).regex(skuPattern);
export const cartItem = z.strictObject({
  productId: id, variantId, addOns: extras, quantity: quantity.default(1), productRevision: revision.optional(),
});
export const lineParams = z.strictObject({ lineId: id });
export const productParams = z.strictObject({ productId: id });
export const cartVersion = z.strictObject({ version });
export const cartChange = z.strictObject({
  version, quantity: quantity.optional(), variantId: variantId.optional(), addOns: extraList().optional(), productRevision: revision.optional(),
  // The price and content that the customer was shown and agrees to. It is compared, never used as a price.
  accept: z.strictObject({ unitAmountMinor: major, revision }).optional(),
}).refine(({ quantity: count, variantId: size, addOns, accept }) => [count, size, addOns, accept].some((value) => value !== undefined), "Send a change.");
export const cartCoupon = z.strictObject({ code, version });

/**
 * A cart from a browser. Quantities may be too high here: the reply then says so for that line,
 * instead of refusing the whole cart. Amounts are only compared with the current price.
 */
const browserItems = z.array(z.strictObject({
  ref: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), productId: id, variantId, addOns: extraList(99).default([]), quantity: z.number().int().min(1).max(999),
  acceptedUnitMinor: major.optional(), acceptedRevision: revision.optional(),
})).min(1).max(maxCartLines).refine((items) => new Set(items.map(({ ref }) => ref)).size === items.length, "Use each reference once.");
export const cartPreview = z.strictObject({ items: browserItems, couponCode: code.optional() });
export const cartMerge = z.strictObject({ items: browserItems });

const whole = (max, digits) => z.string().regex(new RegExp(`^[1-9]\\d{0,${digits - 1}}$`)).transform(Number).pipe(z.number().max(max));
export const wishlistQuery = z.strictObject({ page: whole(1000, 4).default(1), limit: whole(48, 2).default(12) });
export const moveWishlist = cartItem.omit({ productId: true });
const positive = major.refine((value) => value > 0, "Enter an amount above zero.");
const records = (max) => z.array(id).max(max).refine((items) => new Set(items).size === items.length, "Remove duplicate entries.");
const limit = z.number().int().min(1).max(1_000_000);
const discountRule = {
  discountType: z.enum(["fixed", "percentage"]), amountMinor: positive.nullable().optional(), discountBasisPoints: z.number().int().min(1).max(10_000).nullable().optional(),
  maxDiscountMinor: positive.nullable().optional(), minimumSubtotalMinor: major,
};
const couponFields = {
  ...discountRule, description: text(300).nullable().optional(), productIds: records(200), categoryIds: records(50), startsAt: date, expiresAt: date,
  totalLimit: limit.nullable().optional(), perCustomerLimit: limit.nullable().optional(), firstOrderOnly: z.boolean(),
};
const required = ["discountType", "startsAt", "expiresAt"];
export const couponCreate = z.strictObject({
  code, ...Object.fromEntries(Object.entries(couponFields).map(([name, field]) => [name, required.includes(name) ? field : field.optional()])), state: z.enum(["active", "inactive"]).default("inactive"),
});
// The code is missing on purpose: orders and customers refer to it.
export const couponUpdate = z.strictObject({
  ...Object.fromEntries(Object.entries(couponFields).map(([name, field]) => [name, field.optional()])), state: z.enum(["active", "inactive", "archived"]).optional(), version,
});
export const couponPreview = z.strictObject({ ...discountRule, minimumSubtotalMinor: major.default(0), sampleMinor: positive })
  .refine(({ discountType, amountMinor, discountBasisPoints }) => (discountType === "fixed" ? amountMinor : discountBasisPoints) != null, { path: ["discountType"], message: "Enter the discount." })
  // A field of the other type is left over from switching the form. It has no meaning for this rule.
  .transform((rule) => rule.discountType === "fixed" ? { ...rule, discountBasisPoints: null, maxDiscountMinor: null } : { ...rule, amountMinor: null });
export const couponQuery = z.strictObject({
  q: z.string().trim().min(1).max(80).optional(), phase: z.enum(couponPhases).optional(), page: whole(10_000, 5).default(1), limit: whole(100, 3).default(25),
});
