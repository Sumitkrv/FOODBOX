import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { MealKit, Order, Review, ReviewReport, ReviewVote } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { recordAudit } from "./audit.js";

const REVIEW_WINDOW_DAYS = 90;

/* ---------- Pure rating aggregation helper (exported for unit tests) ---------- */

/**
 * Aggregates rating distribution strictly from published reviews.
 * Returns `average: null` when no eligible reviews exist (never invents 0 or 5).
 */
export function computeRatingSummary(ratings) {
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  let count = 0;
  for (const r of ratings) {
    if (r >= 1 && r <= 5 && Number.isInteger(r)) {
      distribution[r] += 1;
      sum += r;
      count += 1;
    }
  }
  const percentages = Object.fromEntries(
    [1, 2, 3, 4, 5].map((star) => [star, count ? Math.round((distribution[star] / count) * 1000) / 10 : 0]),
  );
  return {
    count,
    sum,
    average: count ? Math.round((sum / count) * 100) / 100 : null,
    distribution,
    percentages,
  };
}

async function recalculateMealKitRating(mealKitId, session) {
  const [stats] = await Review.aggregate([
    { $match: { mealKit: mealKitId, status: "published" } },
    { $group: { _id: null, ratingCount: { $sum: 1 }, ratingAverage: { $avg: "$rating" } } },
    { $project: { _id: 0 } },
  ]).session(session ?? null);
  await MealKit.updateOne(
    { _id: mealKitId },
    { $set: stats ?? { ratingCount: 0, ratingAverage: 0 }, $inc: { __v: 1 } },
    { session: session ?? undefined },
  );
}

/* ---------- Legacy exports kept compatible with existing routes/tests ---------- */

export async function submitReview(userId, slug, { orderNumber, orderItemId, ...input }) {
  const kit = await MealKit.findOne({ slug }).select("_id").lean();
  const order = kit && await Order.findOne({
    user: userId, orderNumber, status: "delivered",
    items: { $elemMatch: { _id: orderItemId, mealKit: kit._id } },
  }).select("_id deliveredAt").lean();
  if (!order) throw new AppError(404, "PURCHASE_NOT_FOUND", "A delivered purchase of this meal kit is required to review it.");
  try {
    const review = await Review.create({ ...input, user: userId, mealKit: kit._id, order: order._id, orderItemId });
    return { id: review.id, status: review.status };
  } catch (error) {
    if (error.code === 11000) {
      throw new AppError(409, "DUPLICATE_REVIEW", "You have already reviewed this product for that order.");
    }
    throw error;
  }
}

export async function listModeration({ status, rating, reportedOnly, cursor, limit = 25 }) {
  const filter = {
    ...(status && { status }),
    ...(rating && { rating }),
    ...(reportedOnly === "true" && { reportCount: { $gt: 0 } }),
    ...(cursor && { _id: { $lt: cursor } }),
  };
  const matches = await Review.find(filter)
    .select("mealKit rating title body status moderationReason reportCount helpfulCount reply createdAt publishedAt")
    .sort({ reportCount: -1, _id: -1 })
    .limit(limit + 1)
    .populate("mealKit", "name slug")
    .lean();
  return {
    data: matches.slice(0, limit),
    meta: { nextCursor: matches.length > limit ? String(matches[limit - 1]._id) : null },
  };
}

export function reviewStats() {
  return Review.aggregate([
    { $match: { status: "published" } },
    { $group: { _id: "$mealKit", ratingCount: { $sum: 1 }, ratingAverage: { $avg: "$rating" } } },
  ]);
}

export async function moderateReview(id, status, context = {}) {
  return commerceTransaction(async (session) => {
    const now = new Date();
    const update = {
      status,
      moderatedAt: now,
      ...(context.actor && { moderatedBy: context.actor }),
      ...(context.reason && { moderationReason: context.reason }),
      ...(status === "published" && { publishedAt: now }),
    };
    const review = await Review.findByIdAndUpdate(id, { $set: update }, { session, returnDocument: "after" }).select("mealKit status");
    if (!review) throw new AppError(404, "NOT_FOUND", "The review was not found.");
    await recalculateMealKitRating(review.mealKit, session);
    if (context.actor) {
      await recordAudit(session, { actor: context.actor, requestId: context.requestId }, {
        resourceType: "REVIEW", action: "MODERATED", resource: review._id,
        label: `Review ${status}`, fields: ["status"], reason: context.reason, outcome: "SUCCESS",
      });
    }
    return { id: review.id, status };
  });
}

/* ---------- Phase 15 Verified Reviews ---------- */

const publicProjection = (r) => ({
  id: String(r._id),
  rating: r.rating,
  ...(r.title && { title: r.title }),
  body: r.body,
  verifiedPurchase: true,
  helpfulCount: r.helpfulCount ?? 0,
  ...(r.reply?.text && { reply: { text: r.reply.text, repliedAt: r.reply.repliedAt } }),
  publishedAt: r.publishedAt ?? r.createdAt,
  createdAt: r.createdAt,
});

export async function listPublicReviewsByIdOrSlug(ref, { rating, sort = "recent", cursor, limit = 10 }) {
  const isObjectId = /^[a-f0-9]{24}$/.test(ref);
  const kit = isObjectId
    ? await MealKit.findById(ref).select("_id slug name").lean()
    : await MealKit.findOne({ slug: ref }).select("_id slug name").lean();
  if (!kit) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product was not found.");

  const [allRatings, docs] = await Promise.all([
    Review.find({ mealKit: kit._id, status: "published" }).select("rating").lean(),
    Review.find({
      mealKit: kit._id,
      status: "published",
      ...(rating && { rating }),
      ...(cursor && { _id: { $lt: new Types.ObjectId(cursor) } }),
    })
      .select("rating title body helpfulCount reply publishedAt createdAt")
      .sort(
        sort === "highest" ? { rating: -1, _id: -1 }
          : sort === "lowest" ? { rating: 1, _id: -1 }
            : sort === "helpful" ? { helpfulCount: -1, _id: -1 }
              : { _id: -1 },
      )
      .limit(limit + 1)
      .lean(),
  ]);

  const summary = computeRatingSummary(allRatings.map((r) => r.rating));
  return {
    data: {
      product: { id: String(kit._id), slug: kit.slug, name: kit.name },
      summary,
      reviews: docs.slice(0, limit).map(publicProjection),
    },
    meta: { nextCursor: docs.length > limit ? String(docs[limit - 1]._id) : null },
  };
}

export async function getReviewEligibility(userId) {
  const cutoff = new Date(Date.now() - REVIEW_WINDOW_DAYS * 86_400_000);
  const [orders, existing] = await Promise.all([
    Order.find({ user: userId, status: "delivered", deliveredAt: { $gte: cutoff } })
      .sort({ deliveredAt: -1 })
      .limit(50)
      .select("orderNumber deliveredAt items._id items.mealKit items.slug items.name items.image")
      .lean(),
    Review.find({ user: userId }).select("order mealKit").lean(),
  ]);
  const reviewedKeys = new Set(existing.map((r) => `${r.order}:${r.mealKit}`));
  const seenInResponse = new Set();
  const eligible = [];
  for (const order of orders) {
    for (const item of order.items ?? []) {
      const key = `${order._id}:${item.mealKit}`;
      if (reviewedKeys.has(key) || seenInResponse.has(key)) continue;
      seenInResponse.add(key);
      eligible.push({
        orderNumber: order.orderNumber,
        orderItemId: String(item._id),
        productId: String(item.mealKit),
        slug: item.slug,
        name: item.name,
        ...(item.image && { image: item.image }),
        deliveredAt: order.deliveredAt,
      });
    }
  }
  return { windowDays: REVIEW_WINDOW_DAYS, items: eligible };
}

export async function listOwnReviews(userId) {
  const rows = await Review.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(100)
    .populate("mealKit", "name slug")
    .lean();
  return rows.map((r) => ({
    id: String(r._id),
    product: r.mealKit ? { id: String(r.mealKit._id), name: r.mealKit.name, slug: r.mealKit.slug } : null,
    rating: r.rating,
    title: r.title ?? null,
    body: r.body,
    status: r.status,
    moderationReason: r.moderationReason ?? null,
    reply: r.reply?.text ? { text: r.reply.text, repliedAt: r.reply.repliedAt } : null,
    version: r.__v ?? 0,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function submitVerifiedReview(userId, input, config) {
  if (config?.engagement?.reviewsEnabled === false) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Product reviews are currently disabled.");
  }
  const kit = input.productId
    ? await MealKit.findById(input.productId).select("_id slug").lean()
    : await MealKit.findOne({ slug: input.slug }).select("_id slug").lean();
  if (!kit) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product was not found.");
  const cutoff = new Date(Date.now() - REVIEW_WINDOW_DAYS * 86_400_000);
  const order = await Order.findOne({
    user: userId,
    orderNumber: input.orderNumber,
    status: "delivered",
    deliveredAt: { $gte: cutoff },
    items: { $elemMatch: { _id: input.orderItemId, mealKit: kit._id } },
  }).select("_id").lean();
  if (!order) {
    throw new AppError(404, "PURCHASE_NOT_FOUND", "A delivered purchase of this product within the review window is required.");
  }
  try {
    const review = await Review.create({
      user: userId,
      mealKit: kit._id,
      order: order._id,
      orderItemId: input.orderItemId,
      rating: input.rating,
      ...(input.title && { title: input.title }),
      body: input.body,
      status: "pending",
    });
    return { id: review.id, status: review.status };
  } catch (error) {
    if (error.code === 11000) {
      throw new AppError(409, "DUPLICATE_REVIEW", "You have already submitted a review for this product in that order.");
    }
    throw error;
  }
}

export async function editOwnReview(userId, id, input) {
  return commerceTransaction(async (session) => {
    const review = await Review.findOne({ _id: id, user: userId }).session(session);
    if (!review) throw new AppError(404, "NOT_FOUND", "Review was not found.");
    if (review.status === "withdrawn") {
      throw new AppError(409, "CONFLICT", "Withdrawn reviews cannot be edited.");
    }
    if ((review.__v ?? 0) !== input.version) {
      throw new AppError(409, "CONFLICT", "This review was changed elsewhere. Reload and try again.");
    }
    if (input.rating !== undefined) review.rating = input.rating;
    if (input.title !== undefined) review.title = input.title ?? undefined;
    if (input.body !== undefined) review.body = input.body;
    // Re-moderation applies after edits.
    review.status = "pending";
    review.publishedAt = undefined;
    await review.save({ session });
    await recalculateMealKitRating(review.mealKit, session);
    return { id: review.id, status: review.status, version: review.__v };
  });
}

export async function withdrawOwnReview(userId, id) {
  return commerceTransaction(async (session) => {
    const review = await Review.findOne({ _id: id, user: userId }).session(session);
    if (!review) throw new AppError(404, "NOT_FOUND", "Review was not found.");
    review.status = "withdrawn";
    review.withdrawnAt = new Date();
    await review.save({ session });
    await recalculateMealKitRating(review.mealKit, session);
    return { id: review.id, status: review.status };
  });
}

export async function reportReview(userId, reviewId, { reason, note }) {
  const review = await Review.findOne({ _id: reviewId, status: "published" }).select("_id").lean();
  if (!review) throw new AppError(404, "NOT_FOUND", "Published review not found.");
  try {
    await ReviewReport.create({ review: review._id, reporter: userId, reason, note });
    await Review.updateOne({ _id: review._id }, { $inc: { reportCount: 1 } });
  } catch (error) {
    if (error.code === 11000) {
      return { reported: true, duplicate: true };
    }
    throw error;
  }
  return { reported: true, duplicate: false };
}

export async function toggleHelpfulVote(userId, reviewId) {
  const review = await Review.findOne({ _id: reviewId, status: "published" }).select("_id").lean();
  if (!review) throw new AppError(404, "NOT_FOUND", "Published review not found.");
  const removed = await ReviewVote.findOneAndDelete({ review: review._id, user: userId });
  if (removed) {
    const updated = await Review.findByIdAndUpdate(review._id, { $inc: { helpfulCount: -1 } }, { returnDocument: "after" }).select("helpfulCount").lean();
    return { helpful: false, helpfulCount: Math.max(0, updated?.helpfulCount ?? 0) };
  }
  await ReviewVote.create({ review: review._id, user: userId });
  const updated = await Review.findByIdAndUpdate(review._id, { $inc: { helpfulCount: 1 } }, { returnDocument: "after" }).select("helpfulCount").lean();
  return { helpful: true, helpfulCount: updated?.helpfulCount ?? 1 };
}

export async function replyToReview(reviewId, text, context) {
  const review = await Review.findByIdAndUpdate(
    reviewId,
    { $set: { reply: { text, actor: context.actor, repliedAt: new Date() } } },
    { returnDocument: "after" },
  ).select("_id mealKit reply").lean();
  if (!review) throw new AppError(404, "NOT_FOUND", "Review was not found.");
  await recordAudit(null, context, {
    resourceType: "REVIEW", action: "REPLIED", resource: review._id, label: "Official reply posted", fields: ["reply"], outcome: "SUCCESS",
  });
  return { id: String(review._id), reply: { text: review.reply.text, repliedAt: review.reply.repliedAt } };
}
