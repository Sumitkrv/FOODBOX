import { model, Schema } from "mongoose";
import { documentOptions, integer, text } from "./schema-fields.js";

export const roles = Object.freeze({ customer: "CUSTOMER", admin: "ADMIN", deliveryAgent: "DELIVERY_AGENT" });
export const accountStatus = Object.freeze({
  pending: "PENDING_VERIFICATION", active: "ACTIVE", suspended: "SUSPENDED", deactivated: "DEACTIVATED",
});

const userSchema = new Schema({
  name: text(100),
  email: {
    ...text(254),
    lowercase: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  },
  phone: { ...text(16, false), match: /^\+[1-9]\d{7,14}$/ },
  imageUrl: { ...text(2048, false), match: /^https:\/\/[^\s\\]+$/ },
  // Accounts created with Google have no password until the owner sets one.
  passwordHash: { ...text(512, false), select: false },
  passwordChangedAt: Date,
  // Google's permanent account identifier. Email addresses can change owner, so they never identify a Google account.
  googleId: text(255, false),
  emailVerifiedAt: Date,
  lastLoginAt: Date,
  status: { type: String, enum: Object.values(accountStatus), default: accountStatus.pending, required: true },
  role: { type: String, enum: Object.values(roles), default: roles.customer, required: true, immutable: true },
  sessionVersion: { ...integer(0), default: 0, select: false },
  addressRevision: { ...integer(0), default: 0, select: false },
}, {
  ...documentOptions,
  // Queries leave most of these fields out by default. This also covers a document loaded with them.
  toJSON: {
    transform(document, { passwordHash, googleId, sessionVersion, addressRevision, ...safe }) {
      return safe;
    },
  },
});

userSchema.pre("validate", function () {
  if (this.isModified("passwordHash") && this.passwordHash && !this.isModified("passwordChangedAt")) this.passwordChangedAt = new Date();
  if (this.status === accountStatus.active && !this.emailVerifiedAt) {
    this.invalidate("status", "Only an account with a verified email can be active.");
  }
});

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } });
userSchema.index({ status: 1, createdAt: -1 });

export const User = model("User", userSchema);
