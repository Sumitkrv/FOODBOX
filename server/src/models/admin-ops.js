import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import { adminPermissions, reportFormats, reportStatuses, reportTypes, staffProfiles } from "../utils/admin-fields.js";
import { accountStatus } from "./user.js";
import { boundedArray, documentOptions, integer, reference, text } from "./schema-fields.js";

const appendOnly = (schema, name) => {
  const refuse = () => { throw new Error(`${name} cannot be changed or deleted.`); };
  schema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
  schema.pre("save", function () { if (!this.isNew) refuse(); });
};

/* ---------- Staff permission profile ---------- */

const staffProfileSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  profile: { type: String, enum: staffProfiles, required: true },
  // Optional explicit override; empty means inherit the predefined profile permissions.
  permissions: boundedArray({ type: String, enum: adminPermissions }, 0, adminPermissions.length),
  title: text(80, false),
  active: { type: Boolean, default: true, required: true },
  assignedBy: reference("User", false),
  deactivatedAt: Date,
  deactivatedBy: reference("User", false),
  deactivationReason: text(300, false),
}, { ...documentOptions, optimisticConcurrency: true });
staffProfileSchema.index({ user: 1 }, { unique: true });
staffProfileSchema.index({ profile: 1, active: 1 });
export const StaffProfile = model("StaffProfile", staffProfileSchema);

/* ---------- Append-only customer restriction history ---------- */

const restrictionSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  action: { type: String, enum: ["RESTRICTED", "RESTORED"], required: true, immutable: true },
  reason: { ...text(400), immutable: true },
  previousStatus: { type: String, enum: Object.values(accountStatus), required: true, immutable: true },
  newStatus: { type: String, enum: Object.values(accountStatus), required: true, immutable: true },
  actor: { ...reference("User"), immutable: true },
  requestId: { ...text(64, false), immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });
appendOnly(restrictionSchema, "Customer restriction history");
restrictionSchema.index({ user: 1, createdAt: -1 });
export const CustomerRestriction = model("CustomerRestriction", restrictionSchema);

/* ---------- Private admin report artifact ---------- */

const reportSchema = new Schema({
  reportRef: {
    ...text(24),
    immutable: true,
    default: () => `RPT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
  },
  type: { type: String, enum: reportTypes, required: true, immutable: true },
  format: { type: String, enum: reportFormats, default: "csv", required: true, immutable: true },
  status: { type: String, enum: reportStatuses, default: "READY", required: true },
  requestedBy: { ...reference("User"), immutable: true },
  requiredPermission: { type: String, enum: adminPermissions, required: true, immutable: true },
  purpose: { ...text(300), immutable: true },
  filters: { type: Schema.Types.Mixed, default: {} },
  columns: boundedArray(text(60), 1, 40),
  rowCount: { ...integer(0), default: 0 },
  truncated: { type: Boolean, default: false, required: true },
  sizeBytes: { ...integer(0), default: 0 },
  // Stored privately (excluded from default projections) and deleted automatically on expiry.
  content: { type: String, select: false },
  expiresAt: { type: Date, required: true },
}, documentOptions);
reportSchema.index({ reportRef: 1 }, { unique: true });
reportSchema.index({ requestedBy: 1, createdAt: -1 });
reportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AdminReport = model("AdminReport", reportSchema);

/* ---------- Versioned business settings singleton ---------- */

const settingsFields = {
  displayName: { ...text(120), default: "FOODBOX" },
  legalBusinessName: text(160, false),
  invoiceAddress: text(400, false),
  gstReference: text(40, false),
  supportEmail: { ...text(254, false), lowercase: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  supportPhone: { ...text(16, false), match: /^\+[1-9]\d{7,14}$/ },
  currency: { type: String, enum: ["INR"], default: "INR", required: true },
  timeZone: { type: String, enum: ["Asia/Kolkata"], default: "Asia/Kolkata", required: true },
  defaultLowStockThreshold: integer(0, 1_000_000, false),
  selectionDeadlineHoursBefore: { ...integer(1, 168), default: 24 },
  cancellationCutoffMinutes: { ...integer(0, 10_080), default: 0 },
  deliveryPolicyNote: text(500, false),
  cancellationPolicyNote: text(500, false),
  effectiveFrom: { type: Date, required: true, default: Date.now },
};

const businessSettingsSchema = new Schema({
  key: { ...text(20), default: "default", immutable: true },
  ...settingsFields,
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });
businessSettingsSchema.index({ key: 1 }, { unique: true });
export const BusinessSettings = model("BusinessSettings", businessSettingsSchema);

const settingsHistorySchema = new Schema({
  settingsVersion: { ...integer(0), immutable: true },
  changedFields: boundedArray(text(60), 1, 30),
  snapshot: { type: Schema.Types.Mixed, required: true, immutable: true },
  reason: { ...text(300), immutable: true },
  effectiveFrom: { type: Date, required: true, immutable: true },
  actor: { ...reference("User"), immutable: true },
  requestId: { ...text(64, false), immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });
appendOnly(settingsHistorySchema, "Business settings history");
settingsHistorySchema.index({ createdAt: -1 });
export const BusinessSettingsHistory = model("BusinessSettingsHistory", settingsHistorySchema);
