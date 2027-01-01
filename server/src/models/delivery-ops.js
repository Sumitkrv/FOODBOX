import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import {
  activeAssignmentStatuses, agentAccountStatuses, agentAvailability, assignmentStatuses, custodyStates, declineReasons,
  failureReasons, handoverStatuses, maxDeliveryCodeAttempts, maxQueuedLimit, vehicleTypes,
} from "../utils/delivery-agent-fields.js";
import { boundedArray, digestPattern, documentOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const appendOnly = (schema, name) => {
  const refuse = () => { throw new Error(`${name} cannot be changed or deleted.`); };
  schema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
  schema.pre("save", function () { if (!this.isNew) refuse(); });
};

/* ---------- Delivery agent profile ---------- */

const agentProfileSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  agentReference: {
    ...text(24),
    immutable: true,
    default: () => `AGT-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
  },
  displayName: text(100),
  contactPhone: { ...text(16, false), match: /^\+[1-9]\d{7,14}$/ },
  vehicleType: { type: String, enum: vehicleTypes, default: "SCOOTER", required: true },
  zones: boundedArray(reference("DeliveryZone"), 0, 50),
  accountStatus: { type: String, enum: agentAccountStatuses, default: "ACTIVE", required: true },
  availability: { type: String, enum: agentAvailability, default: "OFFLINE", required: true },
  maxQueuedAssignments: { ...integer(1, maxQueuedLimit), default: 4 },
}, { ...documentOptions, optimisticConcurrency: true });
agentProfileSchema.index({ user: 1 }, { unique: true });
agentProfileSchema.index({ agentReference: 1 }, { unique: true });
agentProfileSchema.index({ accountStatus: 1, availability: 1 });
export const DeliveryAgentProfile = model("DeliveryAgentProfile", agentProfileSchema);

/* ---------- Delivery assignment ---------- */

const assignmentSchema = new Schema({
  assignmentRef: {
    ...text(24),
    immutable: true,
    default: () => `ASG-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
  },
  order: { ...reference("Order"), immutable: true },
  orderNumber: { ...text(40), immutable: true },
  agent: { ...reference("User"), immutable: true },
  zone: reference("DeliveryZone", false),
  generation: { ...integer(1), immutable: true },
  status: { type: String, enum: assignmentStatuses, default: "OFFERED", required: true },
  custodyState: { type: String, enum: custodyStates, default: "at_kitchen", required: true },
  assignedBy: reference("User"),
  assignedAt: { type: Date, required: true, default: Date.now },
  offerExpiresAt: Date,
  acceptedAt: Date,
  pickedUpAt: Date,
  completedAt: Date,
  failedAt: Date,
  revokedAt: Date,
  handoffNote: text(300, false),
  declineReason: { type: String, enum: declineReasons },
  failureReason: { type: String, enum: failureReasons },
  failureNote: text(300, false),
  revokedReason: text(300, false),
}, { ...documentOptions, optimisticConcurrency: true });

assignmentSchema.index({ assignmentRef: 1 }, { unique: true });
// Guarantees at most one active assignment per order under concurrent dispatch races.
assignmentSchema.index(
  { order: 1 },
  { unique: true, partialFilterExpression: { status: { $in: activeAssignmentStatuses } } },
);
assignmentSchema.index({ agent: 1, status: 1, assignedAt: -1 });
assignmentSchema.index({ status: 1, assignedAt: -1 });
export const DeliveryAssignment = model("DeliveryAssignment", assignmentSchema);

/* ---------- Append-only delivery status history ---------- */

const statusEventSchema = new Schema({
  assignment: { ...reference("DeliveryAssignment"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  generation: { ...integer(1), immutable: true },
  from: { type: String, enum: assignmentStatuses },
  to: { type: String, enum: assignmentStatuses, required: true },
  source: { type: String, enum: ["admin", "agent", "customer", "system"], required: true },
  actor: reference("User", false),
  note: text(300, false),
  requestId: text(64, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });
appendOnly(statusEventSchema, "Delivery status history");
statusEventSchema.index({ assignment: 1, createdAt: 1 });
statusEventSchema.index({ order: 1, createdAt: 1 });
export const DeliveryStatusEvent = model("DeliveryStatusEvent", statusEventSchema);

/* ---------- Tracking session ---------- */

const trackingSessionSchema = new Schema({
  assignment: { ...reference("DeliveryAssignment"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  agent: { ...reference("User"), immutable: true },
  generation: { ...integer(1), immutable: true },
  active: { type: Boolean, default: true, required: true },
  startedAt: { type: Date, required: true },
  stoppedAt: Date,
  stopReason: text(80, false),
  lastSeq: { ...integer(0), default: 0 },
  lastSampleAt: Date,
  expiresAt: { type: Date, required: true },
}, documentOptions);
trackingSessionSchema.index({ assignment: 1, active: 1 });
trackingSessionSchema.index({ order: 1, active: 1 });
trackingSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const TrackingSession = model("TrackingSession", trackingSessionSchema);

/* ---------- Latest accepted delivery location ---------- */

const locationSchema = new Schema({
  assignment: { ...reference("DeliveryAssignment"), immutable: true },
  trackingSession: { ...reference("TrackingSession"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  agent: { ...reference("User"), immutable: true },
  generation: { ...integer(1), immutable: true },
  lat: { type: Number, required: true, min: -90, max: 90 },
  lng: { type: Number, required: true, min: -180, max: 180 },
  accuracyMeters: { type: Number, required: true, min: 0, max: 10_000 },
  deviceTimestamp: { type: Date, required: true },
  receivedAt: { type: Date, required: true },
  seq: integer(1),
  qualityWarning: text(120, false),
  expiresAt: { type: Date, required: true },
}, documentOptions);
locationSchema.index({ assignment: 1 }, { unique: true });
locationSchema.index({ order: 1 });
locationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const LatestDeliveryLocation = model("LatestDeliveryLocation", locationSchema);

/* ---------- Delivery verification code challenge ---------- */

const challengeSchema = new Schema({
  order: { ...reference("Order"), immutable: true },
  assignment: { ...reference("DeliveryAssignment"), immutable: true },
  generation: { ...integer(1), immutable: true },
  digest: { type: String, required: true, match: digestPattern, select: false },
  attempts: { ...integer(0, maxDeliveryCodeAttempts + 1), default: 0 },
  maxAttempts: { ...integer(1, 10), default: maxDeliveryCodeAttempts },
  expiresAt: { type: Date, required: true },
  consumedAt: Date,
  invalidatedAt: Date,
}, documentOptions);
challengeSchema.index({ order: 1, assignment: 1, generation: 1 }, { unique: true });
challengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const DeliveryChallenge = model("DeliveryChallenge", challengeSchema);

/* ---------- Cash custody handover ledger ---------- */

const handoverSchema = new Schema({
  handoverRef: {
    ...text(24),
    immutable: true,
    default: () => `CSH-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
  },
  agent: { ...reference("User"), immutable: true },
  collections: boundedArray(reference("CodCollection"), 1, 100),
  expectedMinor: minorAmount(),
  handedOverMinor: minorAmount(),
  discrepancyMinor: { type: Number, required: true, validate: { validator: Number.isInteger, message: "Expected integer paise." } },
  status: { type: String, enum: handoverStatuses, default: "HANDOVER_RECORDED", required: true },
  recordedBy: reference("User"),
  recordedAt: { type: Date, required: true },
  reconciledBy: reference("User", false),
  reconciledAt: Date,
  note: text(400, false),
}, { ...documentOptions, optimisticConcurrency: true });
handoverSchema.index({ handoverRef: 1 }, { unique: true });
handoverSchema.index({ agent: 1, recordedAt: -1 });
handoverSchema.index({ status: 1, recordedAt: -1 });
export const CashHandover = model("CashHandover", handoverSchema);
