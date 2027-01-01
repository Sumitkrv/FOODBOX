import { z } from "zod";
import { cuisines, dietaryTags, dietTypes } from "../utils/catalog-fields.js";
import { isDay } from "../utils/india-time.js";
import { paymentStatuses } from "../utils/payment-fields.js";
import { email } from "./auth.js";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid record ID.");
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid link token.");
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time as HH:MM.");
const day = z.string().refine(isDay, "Enter a date as YYYY-MM-DD.");
const page = (max, fallback) => z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).pipe(z.number().max(max)).default(fallback);

export const byId = z.strictObject({ id });
export const noQuery = z.strictObject({});
export const noBody = z.strictObject({});

export const preferencesUpdate = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  dietTypes: z.array(z.enum(dietTypes)).max(dietTypes.length).optional(),
  cuisines: z.array(z.enum(cuisines)).max(cuisines.length).optional(),
  dietaryTags: z.array(z.enum(dietaryTags)).max(dietaryTags.length).optional(),
  preferredServings: z.number().int().min(1).max(20).nullable().optional(),
  preferredDeliveryTime: clock.nullable().optional(),
});

export const communicationUpdate = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  promotionalEmail: z.boolean().optional(),
  marketingEmail: z.boolean().optional(),
  subscriptionReminders: z.boolean().optional(),
  pushNotifications: z.boolean().optional(),
}).refine(({ version: _, ...rest }) => Object.values(rest).some((v) => v !== undefined), "Choose at least one preference.");

export const reauthenticate = z.strictObject({
  password: z.string().min(1, "Enter your current password.").max(256),
});

export const emailChangeRequest = z.strictObject({
  newEmail: email,
});

export const emailChangeConfirm = z.strictObject({
  token,
});

export const paymentsQuery = z.strictObject({
  page: page(1000, 1),
  limit: page(50, 10),
  status: z.enum(paymentStatuses).optional(),
  method: z.enum(["online", "cod"]).optional(),
  from: day.optional(),
  to: day.optional(),
}).refine(({ from, to }) => !from || !to || from <= to, { path: ["to"], message: "End date must be on or after start date." });

export const closureRequest = z.strictObject({
  confirm: z.literal(true, "Confirm that you understand the consequences of closing your account."),
  reason: z.string().trim().max(500).optional(),
});
