import { model, Schema } from "mongoose";
import { catalogStatuses } from "../utils/catalog-fields.js";
import { documentOptions, integer, photo, slug, text } from "./schema-fields.js";

const categorySchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(100),
  description: text(500, false),
  icon: text(20, false),
  photo: photo(),
  sortOrder: { ...integer(0, 10_000), default: 0 },
  featured: { type: Boolean, default: false, required: true },
  // The admin pages call these Inactive, Active, and Archived.
  status: { type: String, enum: catalogStatuses, default: "draft", required: true },
}, { ...documentOptions, optimisticConcurrency: true });

categorySchema.index({ slug: 1 }, { unique: true });
categorySchema.index({ status: 1, sortOrder: 1, slug: 1 });

export const Category = model("Category", categorySchema);
