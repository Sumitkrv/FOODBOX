import { z } from "zod";
import {
  deliveryAttemptStatuses, helpCategories, helpStatuses, notificationCategories, reviewReportReasons, reviewSortOptions,
  reviewStatuses, supportCategories, supportPriorities, supportStatuses,
} from "../utils/engagement-fields.js";
import { slugPattern } from "../models/schema-fields.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Expected a valid ID.");
const orderNumber = z.string().regex(/^FBX-[A-F0-9]{32}$/, "Expected a valid order reference.");
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const version = z.number().int().min(0);

export const noQuery = z.strictObject({});
export const noBody = z.strictObject({});
export const byId = z.strictObject({ id: objectId });
export const bySlug = z.strictObject({ slug: z.string().trim().min(1).max(100).regex(slugPattern, "Invalid article slug.") });
export const byAttachment = z.strictObject({ id: objectId, attachmentId: objectId });

/* ---------- Reviews ---------- */

export const publicReviewsQuery = z.strictObject({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  sort: z.enum(reviewSortOptions).default("recent"),
  cursor: objectId.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const reviewCreateBody = z.strictObject({
  orderNumber,
  orderItemId: objectId,
  productId: objectId.optional(),
  slug: z.string().trim().min(1).max(100).optional(),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(5, "Write at least a short review.").max(2000),
}).refine((v) => v.productId || v.slug, "Identify the product you are reviewing.");

export const reviewEditBody = z.strictObject({
  version,
  rating: z.number().int().min(1).max(5).optional(),
  title: z.string().trim().max(120).nullable().optional(),
  body: z.string().trim().min(5).max(2000).optional(),
});

export const reviewReportBody = z.strictObject({
  reason: z.enum(reviewReportReasons),
  note: z.string().trim().max(300).optional(),
});

export const adminReviewModerateBody = z.strictObject({
  status: z.enum(["published", "rejected", "hidden"]),
  reason: z.string().trim().max(300).optional(),
});

export const adminReviewReplyBody = z.strictObject({
  text: z.string().trim().min(2).max(1000),
});

export const adminReviewsQuery = z.strictObject({
  status: z.enum(reviewStatuses).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  reportedOnly: z.enum(["true"]).optional(),
  cursor: objectId.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

/* ---------- Notifications & Push ---------- */

export const notificationsQuery = z.strictObject({
  category: z.enum(notificationCategories).optional(),
  unreadOnly: z.enum(["true"]).optional(),
  page,
  limit,
});

export const markAllReadBody = z.strictObject({
  before: z.iso.datetime({ offset: true }).optional(),
});

export const pushSubscribeBody = z.strictObject({
  endpoint: z.string().trim().url().max(1024),
  keys: z.strictObject({
    p256dh: z.string().trim().min(16).max(256),
    auth: z.string().trim().min(8).max(128),
  }),
});

export const pushUnsubscribeBody = z.strictObject({
  endpoint: z.string().trim().url().max(1024),
});

export const deliveriesQuery = z.strictObject({
  status: z.enum(deliveryAttemptStatuses).optional(),
  page,
  limit,
});

/* ---------- Support Tickets ---------- */

export const ticketCreateBody = z.strictObject({
  subject: z.string().trim().min(4).max(160),
  category: z.enum(supportCategories),
  body: z.string().trim().min(10, "Describe your issue in at least 10 characters.").max(4000),
  orderNumber: orderNumber.optional(),
  subscriptionId: objectId.optional(),
  operationKey: z.string().trim().min(6).max(100).optional(),
});

export const ticketMessageBody = z.strictObject({
  body: z.string().trim().min(1).max(4000),
  operationKey: z.string().trim().min(6).max(100).optional(),
});

export const ticketReopenBody = z.strictObject({
  reason: z.string().trim().min(4).max(300),
});

export const customerTicketsQuery = z.strictObject({
  status: z.enum(supportStatuses).optional(),
  page,
  limit,
});

export const adminTicketsQuery = z.strictObject({
  status: z.enum(supportStatuses).optional(),
  category: z.enum(supportCategories).optional(),
  priority: z.enum(supportPriorities).optional(),
  assignedTo: objectId.optional(),
  q: z.string().trim().max(120).optional(),
  page,
  limit,
});

export const adminTicketAssignBody = z.strictObject({
  version,
  assignedTo: objectId.nullable(),
  priority: z.enum(supportPriorities).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const adminTicketTransitionBody = z.strictObject({
  version,
  status: z.enum(supportStatuses),
  reason: z.string().trim().min(3).max(300),
});

export const ticketMessagesQuery = z.strictObject({
  page,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const attachmentQuery = z.strictObject({
  name: z.string().trim().min(1).max(160),
});

/* ---------- Help Center ---------- */

export const publicHelpQuery = z.strictObject({
  category: z.enum(helpCategories).optional(),
  q: z.string().trim().max(120).optional(),
});

export const adminHelpQuery = z.strictObject({
  status: z.enum(helpStatuses).optional(),
  category: z.enum(helpCategories).optional(),
  q: z.string().trim().max(120).optional(),
  page,
  limit,
});

export const helpArticleCreateBody = z.strictObject({
  title: z.string().trim().min(3).max(160),
  slug: z.string().trim().min(3).max(100).regex(slugPattern, "Use lowercase letters, digits, and hyphens."),
  category: z.enum(helpCategories),
  summary: z.string().trim().max(300).optional(),
  body: z.string().trim().min(10).max(10_000),
});

export const helpArticleUpdateBody = z.strictObject({
  version,
  title: z.string().trim().min(3).max(160).optional(),
  category: z.enum(helpCategories).optional(),
  summary: z.string().trim().max(300).nullable().optional(),
  body: z.string().trim().min(10).max(10_000).optional(),
  status: z.enum(["draft", "archived"]).optional(),
});

export const helpArticlePublishBody = z.strictObject({
  version,
});
