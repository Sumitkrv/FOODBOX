import { model, Schema } from "mongoose";
import { isDay } from "../utils/india-time.js";
import { maxMenuEntries, menuStatuses } from "../utils/subscription-fields.js";
import { boundedArray, documentOptions, embeddedOptions, integer, minorAmount, reference, skuPattern, text } from "./schema-fields.js";

const day = { ...text(10), validate: { validator: isDay, message: "Expected a calendar date." } };

// One recipe on a menu. It points to the product and copies nothing from it.
const entrySchema = new Schema({
  mealKit: reference("MealKit"),
  // Which serving sizes are offered that week. Empty means every active one.
  skus: boundedArray({ ...text(100), match: skuPattern }, 0, 20),
  // Added to the box price for each time this meal is chosen.
  premiumMinor: { ...minorAmount(), default: 0 },
  // How often one box may contain it. Zero leaves it to the box plan.
  maxPerBox: { ...integer(0, 21), default: 0 },
  available: { type: Boolean, default: true, required: true },
}, embeddedOptions);

export const menuContent = {
  title: text(120),
  description: text(1000, false),
  // The delivery week, both days included.
  startDate: day,
  endDate: day,
  selectionDeadline: { type: Date, required: true },
  // Empty means every delivery area. A menu for named areas wins over one for every area.
  zones: boundedArray(reference("DeliveryZone"), 0, 100),
  // Which box plans may use this menu. Empty means every plan.
  plans: boundedArray(reference("BoxPlan"), 0, 50),
  entries: boundedArray(entrySchema, 0, maxMenuEntries),
};

// What an administrator edits. Customers never see this record, only a published version of it.
const menuSchema = new Schema({
  code: { ...text(40), immutable: true },
  ...menuContent,
  status: { type: String, enum: menuStatuses, required: true, default: "DRAFT" },
  // The number of the newest published version, or 0.
  publishedVersion: { ...integer(0), default: 0 },
  publishedAt: Date,
  // Set when the draft was changed after its last publication.
  unpublishedChanges: { type: Boolean, default: false, required: true },
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });

menuSchema.pre("validate", function () {
  if (this.endDate < this.startDate) this.invalidate("endDate", "The week cannot end before it starts.");
  const kits = (this.entries ?? []).map((entry) => String(entry.mealKit));
  if (new Set(kits).size !== kits.length) this.invalidate("entries", "List each meal once.");
});

menuSchema.index({ code: 1 }, { unique: true });
menuSchema.index({ status: 1, startDate: 1 });
export const WeeklyMenu = model("WeeklyMenu", menuSchema);

// What was published. It never changes: a later change of the menu is a new version.
const versionSchema = new Schema({
  menu: { ...reference("WeeklyMenu"), immutable: true },
  version: { ...integer(1), immutable: true },
  code: { ...text(40), immutable: true },
  ...Object.fromEntries(Object.entries(menuContent).map(([name, field]) => [name, Array.isArray(field.type) ? { ...field, immutable: true } : { ...field, immutable: true }])),
  // Customers see this version from this moment.
  effectiveAt: { type: Date, required: true, immutable: true },
  publishedBy: { ...reference("User", false), immutable: true },
}, documentOptions);

versionSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"], () => {
  throw new Error("A published menu version cannot be changed.");
});
versionSchema.pre("save", function () {
  if (!this.isNew) throw new Error("A published menu version cannot be changed.");
});
versionSchema.index({ menu: 1, version: 1 }, { unique: true });
versionSchema.index({ endDate: 1, effectiveAt: 1 });
export const MenuVersion = model("MenuVersion", versionSchema);
