import { model, Schema } from "mongoose";
import { integer } from "./schema-fields.js";

const schema = new Schema({
  _id: { type: String, required: true },
  count: integer(1),
  expiresAt: { type: Date, required: true },
}, { strict: "throw" });

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthAttempt = model("AuthAttempt", schema);
