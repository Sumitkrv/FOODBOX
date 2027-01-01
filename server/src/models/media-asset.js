import { model, Schema } from "mongoose";
import { documentOptions, imagePath, integer, reference, text } from "./schema-fields.js";

// One uploaded file. The record is written before the upload starts, so an interrupted upload
// leaves a trace that `npm run media:clean` can remove.
const mediaAssetSchema = new Schema({
  provider: { type: String, enum: ["cloudinary"], required: true, immutable: true },
  publicId: { ...text(200), immutable: true },
  state: { type: String, enum: ["uploading", "ready", "removing"], required: true, default: "uploading" },
  url: { ...imagePath(), required: false },
  width: integer(1, 10_000, false),
  height: integer(1, 10_000, false),
  format: { type: String, enum: ["webp"] },
  bytes: integer(1, 100_000_000, false),
  originalName: text(120, false),
  alt: text(200, false),
  uploadedBy: { ...reference("User", false), immutable: true },
  // Changed whenever a record starts using the file, so that a removal at the same moment fails.
  lastUsedAt: Date,
}, documentOptions);

mediaAssetSchema.pre("validate", function () {
  if (this.state === "ready" && !(this.url && this.width && this.height && this.bytes)) {
    this.invalidate("state", "A ready file needs its address and size.");
  }
});

mediaAssetSchema.index({ publicId: 1 }, { unique: true });
mediaAssetSchema.index({ state: 1, updatedAt: 1 });

export const MediaAsset = model("MediaAsset", mediaAssetSchema);
