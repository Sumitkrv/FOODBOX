import { model, Schema } from "mongoose";
import { reference, text } from "./schema-fields.js";

export const securityEventTypes = Object.freeze([
  "ACCOUNT_REGISTERED", "EMAIL_VERIFIED", "LOGIN_SUCCEEDED", "LOGIN_FAILED", "LOGGED_OUT", "PASSWORD_RESET_REQUESTED",
  "PASSWORD_CHANGED", "SESSION_REVOKED", "ALL_SESSIONS_REVOKED", "REFRESH_TOKEN_REUSED", "GOOGLE_LINKED",
  "GOOGLE_LOGIN_FAILED", "PROFILE_UPDATED", "ACCOUNT_PROVISIONED", "ACCESS_DENIED", "COUPON_GUESSING",
  "REAUTHENTICATED", "EMAIL_CHANGE_REQUESTED", "EMAIL_CHANGED", "DATA_EXPORT_REQUESTED", "ACCOUNT_CLOSURE_REQUESTED",
  "STAFF_PERMISSIONS_CHANGED", "STAFF_DEACTIVATED", "CUSTOMER_RESTRICTED", "CUSTOMER_RESTORED", "REPORT_EXPORTED", "SETTINGS_UPDATED",
]);

// Holds no email, token, or raw IP address. `source` is a keyed digest that only links events together.
const securityEventSchema = new Schema({
  type: { type: String, enum: securityEventTypes, required: true },
  user: reference("User", false),
  requestId: text(64, false),
  source: text(32, false),
  detail: text(60, false),
  expiresAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" });

securityEventSchema.index({ user: 1, createdAt: -1 });
securityEventSchema.index({ type: 1, createdAt: -1 });
securityEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SecurityEvent = model("SecurityEvent", securityEventSchema);
