import { z } from "zod";
import { isDay } from "../utils/india-time.js";
import { adjustmentTypes, alertStates, alertTypes, batchSorts, batchStatuses, movementTypes, reservationStates, stockLevels, wasteReasons } from "../utils/stock-fields.js";
import { units } from "../utils/units.js";

const text = (max) => z.string().trim().min(1).max(max);
const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Choose a record from the list.");
const day = z.string().refine(isDay, "Enter a calendar date.");
const version = z.number().int().nonnegative();
const count = (max) => z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.number().max(max));
const paging = { page: count(10_000).default(1), limit: count(100).default(25) };
const search = z.string().trim().min(1).max(80).optional();
const period = { from: day.optional(), to: day.optional() };
const ordered = (schema) => schema.refine(({ from, to }) => !from || !to || from <= to, { path: ["to"], message: "The end must not be before the start." });
const amount = { quantity: z.number().min(0).max(100_000_000), unit: z.enum(Object.keys(units)) };

export const params = z.strictObject({ id: objectId });
export const noFields = z.strictObject({});
/** Every stock change needs its own key, so that sending it twice cannot count twice. */

export const receiveBody = z.strictObject({
  ingredientId: objectId, supplierId: objectId.optional(),
  reference: text(40).toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]*$/, "Use letters, digits, and hyphens.").optional(),
  lotNumber: text(80).optional(), receiptReference: text(80).optional(), ...amount,
  costMinor: z.number().int().min(0).max(100_000_000_000).optional(),
  receivedOn: day.optional(), manufacturedOn: day.optional(), expiresOn: day.optional(), storageLocation: text(80).optional(), note: text(500).optional(),
});
export const adjustBody = z.strictObject({ version, type: z.enum(adjustmentTypes), ...amount, wasteReason: z.enum(wasteReasons).optional(), reason: text(200) })
  .refine(({ type, wasteReason }) => (type === "WASTE") === Boolean(wasteReason), { path: ["wasteReason"], message: "Choose a waste reason for waste, and for nothing else." });
export const statusBody = z.strictObject({ version, status: z.enum(batchStatuses), reason: text(300) });

export const stockQuery = z.strictObject({ ...paging, q: search, level: z.enum(stockLevels).optional() });
export const batchQuery = z.strictObject({
  ...paging, q: search, ingredient: objectId.optional(), supplier: objectId.optional(), status: z.enum(batchStatuses).optional(),
  expiry: z.enum(["ok", "soon", "expired", "none"]).optional(), stock: z.enum(["in", "empty"]).optional(), sort: z.enum(batchSorts).default("received"),
});
export const movementQuery = ordered(z.strictObject({
  ...paging, ingredient: objectId.optional(), batch: objectId.optional(), reservation: objectId.optional(), type: z.enum(movementTypes).optional(), actor: objectId.optional(), ...period,
}));
export const reservationQuery = ordered(z.strictObject({
  ...paging, state: z.enum(reservationStates).optional(), ingredient: objectId.optional(), batch: objectId.optional(), attention: z.literal("true").transform(() => true).optional(), ...period,
}));
export const alertQuery = z.strictObject({ ...paging, state: z.enum(["OPEN", ...alertStates]).default("OPEN"), type: z.enum(alertTypes).optional() });
