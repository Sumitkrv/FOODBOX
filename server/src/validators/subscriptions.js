import { z } from "zod";
import { skuPattern, slugPattern } from "../models/schema-fields.js";
import { dietTypes, maxAddOnQuantity, maxPriceMinor } from "../utils/catalog-fields.js";
import { postalCodePattern } from "../utils/delivery-fields.js";
import { isDay } from "../utils/india-time.js";
import {
  billingModes, frequencies, maxBoxMeals, maxMenuEntries, menuStatuses, planStatuses, pricingStrategies, subscriptionStatuses,
} from "../utils/subscription-fields.js";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid record ID.");
const text = (max, min = 1) => z.string().trim().min(min).max(max);
const whole = (min, max) => z.number().int().min(min).max(max);
const version = whole(0, Number.MAX_SAFE_INTEGER);
const price = whole(0, maxPriceMinor);
const day = z.string().refine(isDay, "Enter a date as YYYY-MM-DD.");
const moment = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM.");
const hash = z.string().regex(/^[a-f0-9]{64}$/, "Send the revision of the quote.");
const unique = (schema, message = "Remove duplicate entries.") => schema.refine((items) => new Set(items).size === items.length, message);
const page = (max, fallback) => z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).pipe(z.number().max(max)).default(fallback);
const paging = { page: page(1000, 1), limit: page(100, 25) };

export const byId = z.strictObject({ id });
export const byCycle = z.strictObject({ id, cycleId: id });
export const byBox = z.strictObject({ boxId: id });
export const noQuery = z.strictObject({});
export const weeksQuery = z.strictObject({ pincode: z.string().regex(postalCodePattern, "Enter a six-digit PIN code.").optional() });
export const pageQuery = z.strictObject(paging);

/* ---------- A box ---------- */

// The browser names meals and counts. It never sends a price.
const meals = z.array(z.strictObject({
  productId: id, quantity: whole(1, maxBoxMeals),
  addOns: z.array(z.strictObject({ addOnId: z.string().regex(slugPattern).max(80), quantity: whole(1, maxAddOnQuantity) })).max(25)
    .refine((items) => new Set(items.map(({ addOnId }) => addOnId)).size === items.length, "List each extra once.").default([]),
})).min(1, "Choose at least one meal.").max(maxBoxMeals)
  .refine((items) => items.reduce((sum, { quantity }) => sum + quantity, 0) <= maxBoxMeals, `A box holds at most ${maxBoxMeals} meals.`);

const box = { planId: id, menuId: id, servings: whole(1, 20), meals };
export const boxQuote = z.strictObject({ ...box, purchase: z.enum(["once", "subscription"]).default("once"), pincode: z.string().regex(postalCodePattern).optional() });
export const cartBox = z.strictObject(box);
export const cartBoxChange = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("replace"), version, ...box }),
  z.strictObject({ operation: z.literal("accept"), version, totalMinor: price.describe("The price that the customer was shown and agrees to") }),
]);
export const cartVersion = z.strictObject({ version });

/* ---------- Subscriptions ---------- */

const enrollment = { ...box, frequency: z.enum(frequencies), addressId: id, slotId: id };
export const subscriptionQuote = z.strictObject({ ...enrollment, billingMode: z.enum(billingModes) });
const acceptance = {
  revision: hash, policyVersion: text(20),
  // Consent is an explicit act. There is no default.
  accept: z.literal(true, "Confirm that you agree."),
};
export const enroll = z.strictObject({ ...enrollment, billingMode: z.enum(billingModes), useDefaults: z.boolean().default(false), ...acceptance });
export const preferences = z.strictObject({
  version, addressId: id.optional(), deliveryTime: clock.optional(), useDefaults: z.boolean().optional(), meals: meals.optional(),
  plan: z.strictObject({ ...box, frequency: z.enum(frequencies), slotId: id, ...acceptance }).optional().describe("A change of plan. It needs a new quote and new consent"),
}).refine(({ version: _, ...changes }) => Object.values(changes).some((value) => value !== undefined), "Send a change.");
export const selection = z.strictObject({ version: version.describe("The version of the delivery"), meals });
export const renew = z.strictObject({ slotId: id.optional().describe("Another window on the same date") });
export const skip = z.strictObject({ version: version.describe("The version of the delivery") });
export const act = z.strictObject({ version });
export const actWithReason = z.strictObject({ version, reason: text(300).optional() });
const gatewayId = z.string().regex(/^[A-Za-z0-9_]{6,60}$/);
export const verify = z.strictObject({ razorpayPaymentId: gatewayId, razorpaySubscriptionId: gatewayId, razorpaySignature: hash });

/* ---------- Administration: weekly menus ---------- */

export const menuQuery = z.strictObject({ status: z.enum(menuStatuses).optional(), ...paging });
const entry = z.strictObject({
  productId: id, skus: unique(z.array(z.string().regex(skuPattern).max(100)).max(20)).default([]),
  premiumMinor: price.default(0), maxPerBox: whole(0, maxBoxMeals).default(0), available: z.boolean().default(true),
});
const menuFields = {
  title: text(120), description: z.string().trim().max(1000), startDate: day, endDate: day, selectionDeadline: moment,
  zones: unique(z.array(id).max(100)), plans: unique(z.array(id).max(50)),
  entries: z.array(entry).max(maxMenuEntries).refine((items) => new Set(items.map(({ productId }) => productId)).size === items.length, "List each meal once."),
};
export const menuCreate = z.strictObject({ ...menuFields, description: menuFields.description.optional(), zones: menuFields.zones.default([]), plans: menuFields.plans.default([]), entries: menuFields.entries.default([]) });
export const menuUpdate = z.strictObject(menuFields).partial().extend({ version });
export const menuPublish = z.strictObject({ version, publishAt: moment.optional().describe("Customers see the menu from this moment") });
export const versioned = z.strictObject({ version });

/* ---------- Administration: box plans ---------- */

export const planQuery = z.strictObject({ status: z.enum(planStatuses).optional(), ...paging });
const servings = whole(1, 20);
const planFields = {
  name: text(80), description: z.string().trim().max(600), image: z.string().max(500).regex(/^(?:\/(?!\/)|https:\/\/)[^\s\\]+$/, "Expected a website path or HTTPS address.").nullable(),
  minMeals: whole(1, maxBoxMeals), maxMeals: whole(1, maxBoxMeals), servings: unique(z.array(servings).min(1).max(10)),
  categories: unique(z.array(id).max(20)), diets: unique(z.array(z.enum(dietTypes)).max(5)), maxPerRecipe: whole(1, maxBoxMeals),
  allowAddOns: z.boolean(), addOnCodes: unique(z.array(z.string().regex(slugPattern).max(80)).max(25)),
  pricing: z.strictObject({
    strategy: z.enum(pricingStrategies),
    fixed: z.array(z.strictObject({ meals: whole(1, maxBoxMeals), servings, priceMinor: price })).max(100).default([]),
    perMeal: z.array(z.strictObject({ servings, priceMinor: price })).max(20).default([]),
    baseMinor: price.optional(), perServingMinor: price.optional(),
  }),
  freeDelivery: z.boolean(), couponsAllowed: z.boolean(), zones: unique(z.array(id).max(100)),
  subscriptionEligible: z.boolean(), frequencies: unique(z.array(z.enum(frequencies)).max(3)), subscriptionDiscountBps: whole(0, 9000), autoRenewEligible: z.boolean(),
  sortOrder: whole(0, 10_000),
};
const required = ["name", "minMeals", "maxMeals", "servings", "pricing"];
export const planCreate = z.strictObject({
  code: z.string().trim().max(80).regex(slugPattern, "Use lowercase letters, digits, and single hyphens."),
  ...Object.fromEntries(Object.entries(planFields).map(([name, field]) => [name, required.includes(name) ? field : field.optional()])),
});
export const planUpdate = z.strictObject(planFields).partial().extend({ version });
export const planPublish = z.strictObject({ version, effectiveAt: moment.optional().describe("Sold under these terms from this moment") });

/* ---------- Administration: subscriptions ---------- */

export const subscriptionsQuery = z.strictObject({
  status: z.enum(subscriptionStatuses).optional(), billingMode: z.enum(billingModes).optional(),
  q: z.string().trim().max(40).transform((value) => value || undefined).optional().describe("Subscription reference"),
  attention: z.enum(["true"]).optional().describe("Only subscriptions that need a person"), ...paging,
});
export const forecastQuery = z.strictObject({ from: day, to: day, zoneId: id.optional() }).refine(({ from, to }) => from <= to, { path: ["to"], message: "The range ends before it starts." });
