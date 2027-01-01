import { model, Schema } from "mongoose";
import { boundedArray, reference, text } from "./schema-fields.js";

export const auditResources = Object.freeze([
  "PRODUCT", "CATEGORY", "RECIPE", "INGREDIENT", "ADD_ON", "MEDIA", "SUPPLIER", "STOCK", "BATCH", "RESERVATION", "ALERT", "COUPON",
  "DELIVERY_ZONE", "DELIVERY_SLOT", "CHECKOUT", "ORDER", "PAYMENT", "REFUND", "MENU", "BOX_PLAN", "SUBSCRIPTION",
  "STAFF", "CUSTOMER", "REPORT", "SETTINGS", "DELIVERY_AGENT", "DELIVERY_ASSIGNMENT", "CASH_HANDOVER", "CLOSURE_REQUEST",
  "REVIEW", "SUPPORT_TICKET", "HELP_ARTICLE", "NOTIFICATION",
]);
export const auditActions = Object.freeze([
  "CREATED", "UPDATED", "ARCHIVED", "PUBLISHED", "UNPUBLISHED", "STOCK_CHANGED", "UPLOADED", "REMOVED",
  "RECEIVED", "ADJUSTED", "WASTED", "QUARANTINED", "RECALLED", "REOPENED", "ACKNOWLEDGED",
  "COMMITTED", "RELEASED", "EXPIRED", "CONSUMED", "INVALIDATED", "REALLOCATED", "ACTIVATED", "DEACTIVATED", "CANCELLED",
  "STATUS_CHANGED", "ISSUED", "EXCEPTION", "RESOLVED", "CAPTURED", "COLLECTED", "COLLECTED_BY_AGENT", "REQUESTED", "PROCESSED", "FAILED", "RECORDED", "RECONCILED", "DISPUTED",
  "RESTRICTED", "RESTORED", "EXPORTED", "SETTINGS_UPDATED", "PERMISSIONS_CHANGED",
  "MODERATED", "REPLIED", "ASSIGNED", "REASSIGNED",
  "DELIVERY_EXCEPTION_REATTEMPT", "DELIVERY_EXCEPTION_RETURN_PACKAGE", "DELIVERY_EXCEPTION_CANCEL",
]);

// Who changed which catalogue, stock, coupon, delivery, checkout, order, staff, report, or settings record, and which fields.
// Values and secrets are never copied here.
const auditEventSchema = new Schema({
  type: { type: String, required: true, match: new RegExp(`^(${auditResources.join("|")})_(${auditActions.join("|")})$`) },
  // A person, or the part of the program that acted without one.
  actor: reference("User", false),
  service: text(40, false),
  resourceType: { type: String, enum: auditResources, required: true },
  resource: { type: Schema.Types.ObjectId, required: true },
  label: text(200, false),
  requestId: text(64, false),
  operationId: text(200, false),
  reason: text(300, false),
  outcome: { type: String, enum: ["SUCCESS", "DENIED", "FAILED"] },
  fields: boundedArray(text(80), 0, 60),
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });

auditEventSchema.pre("validate", function () {
  if (!this.actor && !this.service) this.invalidate("actor", "Name the person or the service that made this change.");
});

auditEventSchema.index({ resource: 1, createdAt: -1 });
auditEventSchema.index({ resourceType: 1, createdAt: -1 });
auditEventSchema.index({ type: 1, createdAt: -1 });
auditEventSchema.index({ actor: 1, createdAt: -1 });
auditEventSchema.index({ createdAt: -1 });

export const AuditEvent = model("AuditEvent", auditEventSchema);
