import { model, Schema } from "mongoose";
import { reviewReportReasons, reviewReportStatuses, reviewStatuses } from "../utils/engagement-fields.js";
import { documentOptions, embeddedOptions, integer, reference, text } from "./schema-fields.js";

const replySchema = new Schema({
  text: text(1000),
  actor: reference("User"),
  repliedAt: { type: Date, required: true },
}, embeddedOptions);

const reviewSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  mealKit: { ...reference("MealKit"), immutable: true },
  order: { ...reference("Order"), immutable: true },
  orderItemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  rating: integer(1, 5),
  title: text(120, false),
  body: text(2000),
  status: { type: String, enum: reviewStatuses, default: "pending", required: true },
  moderationReason: text(300, false),
  moderatedBy: reference("User", false),
  moderatedAt: Date,
  publishedAt: Date,
  withdrawnAt: Date,
  helpfulCount: { ...integer(0), default: 0 },
  reportCount: { ...integer(0), default: 0 },
  reply: replySchema,
}, { ...documentOptions, optimisticConcurrency: true });

// Prevents duplicate reviews for the same product in the same order across variants/quantities.
reviewSchema.index({ user: 1, order: 1, mealKit: 1 }, { unique: true });
reviewSchema.index({ order: 1, orderItemId: 1 }, { unique: true });
reviewSchema.index({ mealKit: 1, status: 1, createdAt: -1, _id: -1 });
reviewSchema.index({ mealKit: 1, status: 1, rating: -1, _id: -1 });
reviewSchema.index({ mealKit: 1, status: 1, helpfulCount: -1, _id: -1 });
reviewSchema.index({ user: 1, createdAt: -1 });
reviewSchema.index({ status: 1, reportCount: -1, _id: -1 });

export const Review = model("Review", reviewSchema);

/* ---------- Review reports (deduplicated per reporter + review) ---------- */

const reviewReportSchema = new Schema({
  review: { ...reference("Review"), immutable: true },
  reporter: { ...reference("User"), immutable: true },
  reason: { type: String, enum: reviewReportReasons, required: true, immutable: true },
  note: { ...text(300, false), immutable: true },
  status: { type: String, enum: reviewReportStatuses, default: "OPEN", required: true },
  resolvedBy: reference("User", false),
  resolvedAt: Date,
}, documentOptions);
reviewReportSchema.index({ review: 1, reporter: 1 }, { unique: true });
reviewReportSchema.index({ status: 1, createdAt: -1 });
export const ReviewReport = model("ReviewReport", reviewReportSchema);

/* ---------- Helpful votes (deduplicated per user + review) ---------- */

const reviewVoteSchema = new Schema({
  review: { ...reference("Review"), immutable: true },
  user: { ...reference("User"), immutable: true },
}, { timestamps: { createdAt: true, updatedAt: false }, strict: "throw", versionKey: false });
reviewVoteSchema.index({ review: 1, user: 1 }, { unique: true });
export const ReviewVote = model("ReviewVote", reviewVoteSchema);
