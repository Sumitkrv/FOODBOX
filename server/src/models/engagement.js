import { randomUUID } from "node:crypto";
import { model, Schema } from "mongoose";
import {
  deliveryAttemptStatuses, helpCategories, helpStatuses, notificationCategories, notificationChannels,
  supportCategories, supportPriorities, supportStatuses,
} from "../utils/engagement-fields.js";
import { documentOptions, integer, reference, slug, text } from "./schema-fields.js";

const appendOnly = (schema, name) => {
  const refuse = () => { throw new Error(`${name} cannot be changed or deleted.`); };
  schema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], refuse);
  schema.pre("save", function () { if (!this.isNew) refuse(); });
};

/* ---------- Durable notification outbox event ---------- */

const notificationEventSchema = new Schema({
  eventKey: { ...text(160), immutable: true },
  type: { ...text(80), immutable: true },
  category: { type: String, enum: notificationCategories, required: true, immutable: true },
  resourceType: { ...text(40), immutable: true },
  resourceRef: { ...text(80), immutable: true },
  payload: { type: Schema.Types.Mixed, default: {} },
  processedAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
notificationEventSchema.index({ eventKey: 1 }, { unique: true });
notificationEventSchema.index({ processedAt: 1, createdAt: 1 });
export const NotificationEvent = model("NotificationEvent", notificationEventSchema);

/* ---------- Persistent in-app notification ---------- */

const notificationSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  eventKey: { ...text(160), immutable: true },
  category: { type: String, enum: notificationCategories, required: true, immutable: true },
  title: { ...text(140), immutable: true },
  body: { ...text(400), immutable: true },
  href: text(240, false),
  readAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
notificationSchema.index({ user: 1, eventKey: 1 }, { unique: true });
notificationSchema.index({ user: 1, readAt: 1, createdAt: -1 });
notificationSchema.index({ user: 1, category: 1, createdAt: -1 });
export const Notification = model("Notification", notificationSchema);

/* ---------- External delivery attempt ledger ---------- */

const deliveryAttemptSchema = new Schema({
  eventKey: { ...text(160), immutable: true },
  user: { ...reference("User"), immutable: true },
  channel: { type: String, enum: notificationChannels, required: true, immutable: true },
  category: { type: String, enum: notificationCategories, required: true, immutable: true },
  status: { type: String, enum: deliveryAttemptStatuses, default: "QUEUED", required: true },
  subject: text(180, false),
  attempts: { ...integer(0), default: 0 },
  maxAttempts: { ...integer(1, 10), default: 3 },
  nextRunAt: Date,
  lastError: text(120, false),
  providerMessageId: text(180, false),
  acceptedAt: Date,
  suppressedReason: text(120, false),
  leaseId: text(64, false),
  leaseUntil: Date,
}, documentOptions);
// Deduplicates delivery strictly by Event + Recipient + Channel.
deliveryAttemptSchema.index({ eventKey: 1, user: 1, channel: 1 }, { unique: true });
deliveryAttemptSchema.index({ status: 1, nextRunAt: 1 });
export const NotificationDeliveryAttempt = model("NotificationDeliveryAttempt", deliveryAttemptSchema);

/* ---------- Optional Web Push subscription ---------- */

const pushSubscriptionSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  endpoint: { ...text(1024), immutable: true },
  p256dh: { ...text(256), select: false },
  auth: { ...text(128), select: false },
  active: { type: Boolean, default: true, required: true },
  revokedAt: Date,
}, documentOptions);
pushSubscriptionSchema.index({ user: 1, endpoint: 1 }, { unique: true });
pushSubscriptionSchema.index({ active: 1, user: 1 });
export const PushSubscription = model("PushSubscription", pushSubscriptionSchema);

/* ---------- Support ticket ---------- */

const supportTicketSchema = new Schema({
  ticketRef: {
    ...text(24),
    immutable: true,
    default: () => `TKT-${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`,
  },
  user: { ...reference("User"), immutable: true },
  order: { ...reference("Order", false), immutable: true },
  orderNumber: { ...text(40, false), immutable: true },
  subscription: { ...reference("Subscription", false), immutable: true },
  subject: text(160),
  category: { type: String, enum: supportCategories, required: true },
  priority: { type: String, enum: supportPriorities, default: "medium", required: true },
  status: { type: String, enum: supportStatuses, default: "OPEN", required: true },
  assignedTo: reference("User", false),
  firstPublicReplyAt: Date,
  resolvedAt: Date,
  closedAt: Date,
  resolutionReason: text(300, false),
  escalated: { type: Boolean, default: false, required: true },
}, { ...documentOptions, optimisticConcurrency: true });
supportTicketSchema.index({ ticketRef: 1 }, { unique: true });
supportTicketSchema.index({ user: 1, updatedAt: -1 });
supportTicketSchema.index({ status: 1, priority: 1, updatedAt: -1 });
supportTicketSchema.index({ assignedTo: 1, status: 1 });
export const SupportTicket = model("SupportTicket", supportTicketSchema);

/* ---------- Threaded ticket message & strictly separated internal notes ---------- */

const ticketMessageSchema = new Schema({
  ticket: { ...reference("SupportTicket"), immutable: true },
  author: { ...reference("User"), immutable: true },
  authorRole: { type: String, enum: ["CUSTOMER", "STAFF"], required: true, immutable: true },
  // Internal notes are strictly excluded from customer queries, responses, notifications, and exports.
  internal: { type: Boolean, default: false, required: true, immutable: true },
  body: { ...text(4000), immutable: true },
  operationKey: { ...text(100, false), immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });
ticketMessageSchema.index({ ticket: 1, createdAt: 1, _id: 1 });
ticketMessageSchema.index(
  { ticket: 1, author: 1, operationKey: 1 },
  { unique: true, partialFilterExpression: { operationKey: { $type: "string" } } },
);
export const TicketMessage = model("TicketMessage", ticketMessageSchema);

/* ---------- Append-only ticket state history ---------- */

const ticketEventSchema = new Schema({
  ticket: { ...reference("SupportTicket"), immutable: true },
  from: { type: String, enum: supportStatuses },
  to: { type: String, enum: supportStatuses, required: true },
  actor: { ...reference("User"), immutable: true },
  actorRole: { type: String, enum: ["CUSTOMER", "STAFF", "SYSTEM"], required: true },
  reason: text(300, false),
  operationKey: text(100, false),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });
appendOnly(ticketEventSchema, "Support ticket history");
ticketEventSchema.index({ ticket: 1, createdAt: 1 });
export const TicketEvent = model("TicketEvent", ticketEventSchema);

/* ---------- Private support evidence attachment ---------- */

const attachmentSchema = new Schema({
  ticket: { ...reference("SupportTicket"), immutable: true },
  uploadedBy: { ...reference("User"), immutable: true },
  filename: { ...text(160), immutable: true },
  mimeType: { type: String, enum: ["image/webp"], required: true, immutable: true },
  sizeBytes: integer(1, 10_485_760),
  width: integer(1, 4096),
  height: integer(1, 4096),
  // Stored privately (never public URLs) and purged automatically via TTL.
  data: { type: Buffer, required: true, select: false },
  expiresAt: { type: Date, required: true },
}, documentOptions);
attachmentSchema.index({ ticket: 1, createdAt: -1 });
attachmentSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const SupportAttachment = model("SupportAttachment", attachmentSchema);

/* ---------- Versioned searchable help center articles ---------- */

const helpArticleSchema = new Schema({
  title: text(160),
  slug: { ...slug(100), immutable: true },
  category: { type: String, enum: helpCategories, required: true },
  summary: text(300, false),
  body: text(10_000),
  status: { type: String, enum: helpStatuses, default: "draft", required: true },
  publishedAt: Date,
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });
helpArticleSchema.index({ slug: 1 }, { unique: true });
helpArticleSchema.index({ status: 1, category: 1, title: 1 });
export const HelpArticle = model("HelpArticle", helpArticleSchema);
