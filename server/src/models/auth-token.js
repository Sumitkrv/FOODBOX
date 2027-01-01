import { model, Schema } from "mongoose";
import { digestPattern, documentOptions, integer, reference } from "./schema-fields.js";

const schema = new Schema({
  user: reference("User"),
  purpose: { type: String, enum: ["verify_email", "reset_password"], required: true },
  digest: { type: String, required: true, match: digestPattern, select: false },
  sessionVersion: integer(0),
  // Set at registration. Lets the browser that chose the password verify without typing it again.
  browserDigest: { type: String, match: digestPattern, select: false },
  expiresAt: { type: Date, required: true },
}, documentOptions);

schema.index({ user: 1, purpose: 1 }, { unique: true });
schema.index({ digest: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthToken = model("AuthToken", schema);
