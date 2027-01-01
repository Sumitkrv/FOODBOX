import { model, Schema } from "mongoose";
import { boundedArray, digestPattern, documentOptions, embeddedOptions, integer, reference, text } from "./schema-fields.js";

// Enough replaced tokens to recognise a stolen one. Older tokens are simply unknown.
export const tokenHistoryLimit = 50;

// One record per signed-in device. Its ID stays the same while the refresh token rotates, so it is
// both the session ID in access tokens and the token family that a replayed token revokes.
const sessionSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  tokenDigest: { type: String, match: digestPattern, required: true, select: false },
  previousDigests: { ...boundedArray({ type: String, match: digestPattern }, 0, tokenHistoryLimit), select: false },
  generation: { ...integer(0), default: 0 },
  rotatedAt: Date,
  sessionVersion: { ...integer(0), default: 0, immutable: true },
  remember: { type: Boolean, default: false, required: true, immutable: true },
  method: { type: String, enum: ["password", "google"], default: "password", required: true, immutable: true },
  // Empty for browsers that are not recognised.
  device: new Schema({ browser: text(40, false), system: text(40, false) }, embeddedOptions),
  lastUsedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, immutable: true },
  revokedAt: Date,
  revokedReason: { type: String, enum: ["signed_out", "signed_out_everywhere", "revoked_by_user", "password_changed", "token_reused"] },
}, documentOptions);

sessionSchema.index({ tokenDigest: 1 }, { unique: true });
sessionSchema.index({ previousDigests: 1 });
sessionSchema.index({ user: 1, revokedAt: 1, lastUsedAt: -1 });
// Cleanup only. Sign-in checks always compare expiresAt themselves.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = model("Session", sessionSchema);
