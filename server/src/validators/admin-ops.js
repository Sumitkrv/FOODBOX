import { z } from "zod";
import {
  adminPermissions, datePresets, exceptionPriorities, exceptionTypes, groupIntervals, reportFormats, reportTypes, staffProfiles,
} from "../utils/admin-fields.js";
import { isDay } from "../utils/india-time.js";
import { auditActions, auditResources } from "../models/audit-event.js";
import { accountStatus } from "../models/user.js";
import { accountName, email, password } from "./auth.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Expected a valid ID.");
const day = z.string().refine(isDay, "Expected a calendar date (YYYY-MM-DD).");
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(25);
const version = z.number().int().min(0);
const reason = z.string().trim().min(3, "Provide a brief reason.").max(300);

export const noQuery = z.strictObject({});
export const byId = z.strictObject({ id: objectId });

export const analyticsQuery = z.strictObject({
  preset: z.enum(datePresets).default("30d"),
  from: day.optional(),
  to: day.optional(),
  groupBy: z.enum(groupIntervals).default("day"),
  zoneId: objectId.optional(),
}).superRefine((value, ctx) => {
  if (value.preset === "custom" && (!value.from || !value.to)) {
    ctx.addIssue({ code: "custom", path: ["from"], message: "Choose both start and end dates for a custom range." });
  }
  if (value.from && value.to && value.from > value.to) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "End date must be on or after the start date." });
  }
});

export const exceptionsQuery = z.strictObject({
  type: z.enum(exceptionTypes).optional(),
  priority: z.enum(exceptionPriorities).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const customersQuery = z.strictObject({
  q: z.string().trim().max(120).optional(),
  status: z.enum(Object.values(accountStatus)).optional(),
  verified: z.enum(["true", "false"]).optional(),
  hasClosureRequest: z.enum(["true"]).optional(),
  page,
  limit,
});

export const customerActionBody = z.strictObject({
  reason,
});

export const staffCreateBody = z.strictObject({
  name: accountName,
  email,
  password,
  profile: z.enum(staffProfiles),
  title: z.string().trim().max(80).optional(),
  permissions: z.array(z.enum(adminPermissions)).max(adminPermissions.length).optional(),
});

export const staffPermissionsBody = z.strictObject({
  version,
  profile: z.enum(staffProfiles),
  title: z.string().trim().max(80).nullable().optional(),
  permissions: z.array(z.enum(adminPermissions)).max(adminPermissions.length).optional(),
  reason,
});

export const staffDeactivateBody = z.strictObject({
  version,
  reason,
});

export const reportCreateBody = z.strictObject({
  type: z.enum(reportTypes),
  format: z.enum(reportFormats).default("csv"),
  from: day,
  to: day,
  purpose: z.string().trim().min(5, "State the purpose of this export.").max(300),
  columns: z.array(z.string().trim().min(1).max(60)).min(1).max(30).optional(),
}).superRefine((value, ctx) => {
  if (value.from > value.to) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "End date must be on or after the start date." });
  }
});

export const reportsQuery = z.strictObject({
  type: z.enum(reportTypes).optional(),
  page,
  limit,
});

export const auditQuery = z.strictObject({
  resourceType: z.enum(auditResources).optional(),
  action: z.enum(auditActions).optional(),
  actor: objectId.optional(),
  from: day.optional(),
  to: day.optional(),
  q: z.string().trim().max(120).optional(),
  page,
  limit,
});

// Strict allowlist: secret fields, keys, URIs, and env flags are deliberately rejected as unknown keys.
export const settingsUpdateBody = z.strictObject({
  version,
  reason,
  displayName: z.string().trim().min(2).max(120).optional(),
  legalBusinessName: z.string().trim().max(160).nullable().optional(),
  invoiceAddress: z.string().trim().max(400).nullable().optional(),
  gstReference: z.string().trim().max(40).nullable().optional(),
  supportEmail: email.nullable().optional(),
  supportPhone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Use international format, e.g. +919876543210.").nullable().optional(),
  defaultLowStockThreshold: z.number().int().min(0).max(1_000_000).nullable().optional(),
  selectionDeadlineHoursBefore: z.number().int().min(1).max(168).optional(),
  cancellationCutoffMinutes: z.number().int().min(0).max(10_080).optional(),
  deliveryPolicyNote: z.string().trim().max(500).nullable().optional(),
  cancellationPolicyNote: z.string().trim().max(500).nullable().optional(),
  effectiveFrom: z.iso.datetime({ offset: true }).optional(),
});
