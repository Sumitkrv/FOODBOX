import { z } from "zod";
import { maxPriceMinor } from "../utils/catalog-fields.js";
import { addressLabels, maxClosedDates, maxSlotCapacity, maxZonePins, postalCodePattern, recordStates, slotViews, weekdays } from "../utils/delivery-fields.js";
import { isDay } from "../utils/india-time.js";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid record ID.");
const version = z.number().int().nonnegative();
const text = (length) => z.string().trim().min(1).max(length);
const optional = (length) => z.string().trim().max(length).transform((value) => value || undefined).optional();
export const postalCode = z.string().trim().regex(postalCodePattern, "Enter a six-digit PIN code.");

/* ---------- Addresses ---------- */

/**
 * Brings the usual ways to write an Indian number to one form: 98765 43210, 098765-43210,
 * 0091 98765 43210, and +91 (98765) 43210 all become +919876543210. This checks how a number is
 * written. It says nothing about whose number it is.
 */
export function normalizePhone(value) {
  const digits = value.replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (/^0?[1-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return /^91[1-9]\d{9}$/.test(digits) ? `+${digits}` : digits.replace(/^\+910(?=[1-9]\d{9}$)/, "+91");
}
const phone = z.string().trim().max(30).transform(normalizePhone).refine((value) => value.startsWith("+91") ? /^\+91[1-9]\d{9}$/.test(value) : /^\+[1-9]\d{7,14}$/.test(value),
  "Enter a 10-digit phone number, or a number with its country code.");

const addressFields = {
  recipientName: text(100), phone, building: text(120), line1: text(160), line2: optional(160), locality: optional(120), landmark: optional(120),
  city: text(100), state: text(100), postalCode, countryCode: z.literal("IN", "FOODBOX delivers in India only.").default("IN"),
  deliveryInstructions: optional(300), label: z.enum(addressLabels).optional(), labelName: optional(50), isDefault: z.boolean().optional(),
};
const nameNeedsOther = [({ label, labelName }) => !labelName || label === "OTHER", { path: ["labelName"], message: "Only an address with the label OTHER has an own name." }];
export const addressCreate = z.strictObject(addressFields).refine(...nameNeedsOther);
export const addressUpdate = z.strictObject({ ...addressFields, version }).refine(...nameNeedsOther);

/* ---------- Public delivery ---------- */

// The service checks the PIN code itself, so that a malformed one has its own error code.
const pincode = z.string().trim().max(20);
const day = z.string().refine(isDay, "Enter a date as YYYY-MM-DD.");
export const pinQuery = z.strictObject({ pincode });
export const slotQuery = z.strictObject({ pincode, date: day.optional() });

/* ---------- Checkout ---------- */

export const checkoutQuote = z.strictObject({ addressId: id, slotId: id, version });
export const checkoutSession = checkoutQuote.extend({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/, "Send the fingerprint of the quote.") });

/* ---------- Administration ---------- */

const whole = (max, fallback) => z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).pipe(z.number().max(max)).default(fallback);
const paging = { page: whole(1000, 1), limit: whole(100, 25) };
const search = z.string().trim().max(80).transform((value) => value || undefined).optional();
const major = z.number().int().min(0).max(maxPriceMinor);
const unique = (items) => new Set(items).size === items.length;
const state = z.enum(recordStates);
const endCheckouts = z.boolean().optional().describe("Agrees that open checkouts which rely on this end. Without it, the change is refused while there are any");

export const zoneQuery = z.strictObject({ q: search, state: state.optional(), ...paging });
const zoneFields = {
  name: text(120), postalCodes: z.array(postalCode).min(1, "Add at least one PIN code.").max(maxZonePins).refine(unique, "List each PIN code once."),
  city: text(100).nullable(), stateName: text(100).nullable(), baseFeeMinor: major, minimumSubtotalMinor: major, freeDeliveryFromMinor: major.min(1).nullable(),
  leadTimeMinutes: z.number().int().min(0).max(7 * 24 * 60), deliveryDays: z.array(z.enum(weekdays)).min(1, "Choose at least one day.").max(7).refine(unique, "List each day once."),
  closedDates: z.array(day).max(maxClosedDates).refine(unique, "List each date once."), paused: z.boolean(), pauseNote: text(200).nullable(), codAvailable: z.boolean(),
};
const optionalZone = ["city", "stateName", "minimumSubtotalMinor", "freeDeliveryFromMinor", "closedDates", "paused", "pauseNote", "codAvailable"];
export const zoneCreate = z.strictObject({ ...zoneFields, state: state.exclude(["archived"]) }).partial(Object.fromEntries([...optionalZone, "state"].map((name) => [name, true])));
export const zoneUpdate = z.strictObject({ ...zoneFields, state }).partial().extend({ version, endCheckouts });
export const versionedArchive = z.strictObject({ version, endCheckouts });

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM.");
const cutoffMinutes = z.number().int().min(0).max(14 * 24 * 60).describe("How long before the start bookings close");
const slotFields = { date: day, startTime: clock, endTime: clock, cutoffMinutes, capacity: z.number().int().min(0).max(maxSlotCapacity).describe("In orders, not in kits or servings"), surchargeMinor: major };
export const slotListQuery = z.strictObject({ q: search, zoneId: id.optional(), date: day.optional(), view: z.enum(slotViews).default("upcoming"), ...paging });
export const slotCreate = z.strictObject({ zoneId: id, ...slotFields, surchargeMinor: major.default(0), state: state.exclude(["archived"]).optional() });
export const slotUpdate = z.strictObject({ ...slotFields, state }).partial().extend({ version, endCheckouts });
export const slotGenerate = z.strictObject({
  zoneId: id, from: day, to: day, days: z.array(z.enum(weekdays)).min(1, "Choose at least one day.").max(7).refine(unique, "List each day once."),
  windows: z.array(z.strictObject({ startTime: clock, endTime: clock })).min(1, "Add at least one window.").max(12)
    .refine((items) => unique(items.map(({ startTime, endTime }) => `${startTime}-${endTime}`)), "List each window once."),
  capacity: slotFields.capacity, cutoffMinutes, surchargeMinor: major.default(0),
}).refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= 92 * 86_400_000, { path: ["to"], message: "Create slots for at most three months at once." });
