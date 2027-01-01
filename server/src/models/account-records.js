import { model, Schema } from "mongoose";
import { cuisines, dietaryTags, dietTypes } from "../utils/catalog-fields.js";
import { boundedArray, digestPattern, documentOptions, integer, reference, text } from "./schema-fields.js";

/* ---------- Customer shopping preferences ---------- */

const preferencesSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  dietTypes: boundedArray({ type: String, enum: dietTypes }, 0, dietTypes.length),
  cuisines: boundedArray({ type: String, enum: cuisines }, 0, cuisines.length),
  dietaryTags: boundedArray({ type: String, enum: dietaryTags }, 0, dietaryTags.length),
  preferredServings: integer(1, 20, false),
  preferredDeliveryTime: { ...text(5, false), match: /^([01]\d|2[0-3]):[0-5]\d$/ },
}, { ...documentOptions, optimisticConcurrency: true });
preferencesSchema.index({ user: 1 }, { unique: true });
export const UserPreferences = model("UserPreferences", preferencesSchema);

/* ---------- Communication consent ---------- */

// Optional marketing and promotional opt-ins ALWAYS default to false.
const consentSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  promotionalEmail: { type: Boolean, default: false, required: true },
  marketingEmail: { type: Boolean, default: false, required: true },
  subscriptionReminders: { type: Boolean, default: false, required: true },
  pushNotifications: { type: Boolean, default: false, required: true },
  promotionalUpdatedAt: Date,
  marketingUpdatedAt: Date,
  remindersUpdatedAt: Date,
  pushUpdatedAt: Date,
}, { ...documentOptions, optimisticConcurrency: true });
consentSchema.index({ user: 1 }, { unique: true });
export const CommunicationConsent = model("CommunicationConsent", consentSchema);

/* ---------- Short-lived recent reauthentication proof ---------- */

const reauthSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  session: { ...reference("Session"), immutable: true },
  sessionVersion: integer(0),
  method: { type: String, enum: ["password"], required: true },
  verifiedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
}, documentOptions);
reauthSchema.index({ user: 1, session: 1 }, { unique: true });
reauthSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const RecentReauth = model("RecentReauth", reauthSchema);

/* ---------- Secure email change request ---------- */

const emailChangeSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  oldEmail: { ...text(254), lowercase: true },
  newEmail: { ...text(254), lowercase: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  tokenDigest: { type: String, required: true, match: digestPattern, select: false },
  sessionVersion: integer(0),
  expiresAt: { type: Date, required: true },
  usedAt: Date,
}, documentOptions);
emailChangeSchema.index({ user: 1 }, { unique: true });
emailChangeSchema.index({ tokenDigest: 1 }, { unique: true });
emailChangeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const EmailChangeRequest = model("EmailChangeRequest", emailChangeSchema);

/* ---------- Personal data export request ---------- */

export const exportStatuses = Object.freeze(["REQUESTED", "PROCESSING", "READY", "FAILED", "EXPIRED"]);

const dataExportSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  status: { type: String, enum: exportStatuses, default: "REQUESTED", required: true },
  // Strict allowlisted JSON stored privately and never served via a public URL.
  payload: { type: Schema.Types.Mixed, select: false },
  sizeBytes: integer(0, 5_000_000, false),
  failureReason: text(200, false),
  completedAt: Date,
  expiresAt: { type: Date, required: true },
}, documentOptions);
dataExportSchema.index({ user: 1, createdAt: -1 });
dataExportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const DataExportRequest = model("DataExportRequest", dataExportSchema);

/* ---------- Account closure request ---------- */

export const closureStatuses = Object.freeze(["REQUESTED", "BLOCKED", "READY_FOR_REVIEW", "COMPLETED", "CANCELLED"]);

const closureSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  status: { type: String, enum: closureStatuses, required: true },
  reason: text(500, false),
  blockers: boundedArray(text(60), 0, 20),
  confirmedAt: { type: Date, required: true },
  cancelledAt: Date,
  completedAt: Date,
}, { ...documentOptions, optimisticConcurrency: true });
closureSchema.index({ user: 1, createdAt: -1 });
closureSchema.index(
  { user: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"] } } },
);
export const AccountClosureRequest = model("AccountClosureRequest", closureSchema);
