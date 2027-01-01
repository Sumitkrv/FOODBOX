import { z } from "zod";
import {
  agentAccountStatuses, agentAvailability, assignmentStatuses, declineReasons, failureReasons, handoverStatuses, maxQueuedLimit, vehicleTypes,
} from "../utils/delivery-agent-fields.js";
import { isDay } from "../utils/india-time.js";

const id = z.string().regex(/^[a-f0-9]{24}$/, "Invalid record ID.");
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, "Enter a valid phone number with country code.");
const text = (max, min = 1) => z.string().trim().min(min).max(max);
const page = (max, fallback) => z.string().regex(/^[1-9]\d{0,3}$/).transform(Number).pipe(z.number().max(max)).default(fallback);
const day = z.string().refine(isDay, "Enter a date as YYYY-MM-DD.");

export const byId = z.strictObject({ id });
export const noQuery = z.strictObject({});
export const noBody = z.strictObject({});
export const versioned = z.strictObject({ version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) });

export const agentSelfUpdate = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  displayName: text(100).optional(),
  availability: z.enum(agentAvailability).optional(),
  contactPhone: phone.nullable().optional(),
}).refine(({ version: _, ...rest }) => Object.values(rest).some((v) => v !== undefined), "Send at least one field to update.");

export const adminAgentCreate = z.strictObject({
  userId: id,
  displayName: text(100),
  contactPhone: phone.optional(),
  vehicleType: z.enum(vehicleTypes).default("SCOOTER"),
  zones: z.array(id).max(50).default([]),
  accountStatus: z.enum(agentAccountStatuses).default("ACTIVE"),
  maxQueuedAssignments: z.number().int().min(1).max(maxQueuedLimit).default(4),
});

export const adminAgentUpdate = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  displayName: text(100).optional(),
  contactPhone: phone.nullable().optional(),
  vehicleType: z.enum(vehicleTypes).optional(),
  zones: z.array(id).max(50).optional(),
  accountStatus: z.enum(agentAccountStatuses).optional(),
  availability: z.enum(agentAvailability).optional(),
  maxQueuedAssignments: z.number().int().min(1).max(maxQueuedLimit).optional(),
});

export const assignmentsQuery = z.strictObject({
  status: z.enum(assignmentStatuses).optional(),
  page: page(1000, 1),
  limit: page(50, 20),
});

export const dispatchQuery = z.strictObject({
  date: day.optional(),
  zoneId: id.optional(),
  status: z.enum(["packed", "out_for_delivery", "delivery_failed", "delivered"]).optional(),
});

export const assignBody = z.strictObject({
  agentId: id,
});

export const reassignBody = z.strictObject({
  agentId: id,
  reason: text(300),
  confirmCustodyTransfer: z.boolean().default(false),
});

export const declineBody = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  reason: z.enum(declineReasons),
});

export const pickupBody = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  checklistConfirmed: z.literal(true, "Confirm the pickup handoff checklist."),
  note: text(300).optional(),
});

export const locationSample = z.strictObject({
  trackingSessionId: id,
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracyMeters: z.number().finite().min(0).max(10_000),
  deviceTimestamp: z.iso.datetime({ offset: true }).transform((v) => new Date(v)),
  seq: z.number().int().min(1).max(1_000_000),
});

export const completeBody = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code.").optional(),
  exceptionNote: text(300).optional(),
});

export const failBody = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  reason: z.enum(failureReasons),
  note: text(300).optional(),
  packageReturned: z.boolean().default(false),
});

export const codCollectBody = z.strictObject({
  amountMinor: z.number().int().positive(),
  reference: text(120).optional(),
  note: text(300).optional(),
});

export const resolveExceptionBody = z.strictObject({
  action: z.enum(["reattempt", "return_package", "cancel"]),
  note: text(300),
});

export const handoverCreate = z.strictObject({
  agentId: id,
  collectionIds: z.array(id).min(1).max(100),
  handedOverMinor: z.number().int().min(0),
  note: text(400).optional(),
});

export const handoverReconcile = z.strictObject({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  status: z.enum(["RECONCILED", "DISPUTED"]),
  note: text(400).optional(),
});

export const handoverQuery = z.strictObject({
  status: z.enum(handoverStatuses).optional(),
  agentId: id.optional(),
  page: page(1000, 1),
  limit: page(50, 20),
});
