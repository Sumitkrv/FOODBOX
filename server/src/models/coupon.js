import { model, Schema } from "mongoose";
import { boundedArray, currency, documentOptions, integer, minorAmount, reference, text } from "./schema-fields.js";

const couponSchema = new Schema({
  code: { ...text(32), uppercase: true, match: /^[A-Z0-9][A-Z0-9_-]{1,31}$/, immutable: true },
  description: text(300, false),
  // `draft` and `disabled` both mean that customers cannot use it. `archived` also hides it from daily work.
  status: { type: String, enum: ["draft", "active", "disabled", "archived"], default: "draft", required: true },
  currency: currency(),
  discountType: { type: String, enum: ["fixed", "percentage"], required: true },
  amountMinor: integer(1, Number.MAX_SAFE_INTEGER, false),
  // 1000 basis points are 10 percent.
  discountBasisPoints: integer(1, 10_000, false),
  maxDiscountMinor: integer(1, Number.MAX_SAFE_INTEGER, false),
  // Compared with the eligible lines only, not with the whole cart.
  minimumSubtotalMinor: { ...minorAmount(), default: 0 },
  // A line is eligible when its product is listed, or any of its categories is. Two empty lists mean every line.
  products: boundedArray(reference("MealKit"), 0, 200),
  categories: boundedArray(reference("Category"), 0, 50),
  startsAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  totalLimit: integer(1, Number.MAX_SAFE_INTEGER, false),
  perCustomerLimit: integer(1, Number.MAX_SAFE_INTEGER, false),
  firstOrderOnly: { type: Boolean, default: false, required: true },
  // Grows with every redemption and release, so that two of them can never pass the same limit check.
  redemptionRevision: { ...integer(0), default: 0 },
  createdBy: { ...reference("User", false), immutable: true },
  updatedBy: reference("User", false),
}, { ...documentOptions, optimisticConcurrency: true });

couponSchema.pre("validate", function () {
  if (this.expiresAt <= this.startsAt) this.invalidate("expiresAt", "Coupon expiry must follow its start.");
  const fixed = this.discountType === "fixed";
  if (fixed && (this.amountMinor == null || this.discountBasisPoints != null || this.maxDiscountMinor != null)) {
    this.invalidate("amountMinor", "A fixed coupon needs a fixed amount without percentage fields.");
  }
  if (this.discountType === "percentage" && (this.discountBasisPoints == null || this.amountMinor != null)) {
    this.invalidate("discountBasisPoints", "A percentage coupon needs basis points without a fixed amount.");
  }
  if (this.perCustomerLimit > this.totalLimit) {
    this.invalidate("perCustomerLimit", "Per-customer use cannot exceed the total limit.");
  }
});

couponSchema.index({ code: 1 }, { unique: true });
couponSchema.index({ status: 1, expiresAt: 1 });
couponSchema.index({ createdAt: -1, _id: -1 });

export const Coupon = model("Coupon", couponSchema);
