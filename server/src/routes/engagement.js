import express, { Router } from "express";
import { requirePermission } from "../middleware/staff-auth.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { contentTypes } from "../services/media.js";
import {
  getUnreadNotificationCount, listDeliveryAttempts, listNotifications, markAllNotificationsRead, markNotificationRead,
  registerPushSubscription, removePushSubscription, retryDeliveryAttempt,
} from "../services/notifications.js";
import {
  editOwnReview, getReviewEligibility, listModeration, listOwnReviews, listPublicReviewsByIdOrSlug, moderateReview,
  replyToReview, reportReview, submitVerifiedReview, toggleHelpfulVote, withdrawOwnReview,
} from "../services/reviews.js";
import {
  assignTicket, createSupportTicket, downloadTicketAttachment, getAdminTicket, getEngagementAnalytics, getOwnTicket,
  getPublicHelpArticle, listAdminHelpArticles, listAdminTickets, listOwnTickets, listPublicHelpArticles, listTicketMessages,
  postCustomerMessage, postInternalNote, postStaffReply, publishHelpArticle, reopenOwnTicket, saveHelpArticle,
  transitionTicket, uploadTicketAttachment,
} from "../services/support.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/engagement.js";
import { slugParams } from "../validators/catalog.js";

const body = (v) => validate("body", v);
const query = (v = schema.noQuery) => validate("query", v);
const byId = validate("params", schema.byId);
const bySlug = validate("params", schema.bySlug);
const byAttach = validate("params", schema.byAttachment);
const minute = 60_000;

/** Public read-only routes for review summaries and published help articles. */
export function publicEngagementRoutes(database, { limitScale = 1 } = {}) {
  const router = Router();
  const limit = ipRateLimit(120 * limitScale, minute);

  router.get("/products/:slug/reviews/summary", limit, database, validate("params", slugParams), query(schema.publicReviewsQuery), async (req, res) => {
    const { data, meta } = await listPublicReviewsByIdOrSlug(res.locals.params.slug, res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/help/articles", limit, database, query(schema.publicHelpQuery), async (req, res) => {
    sendData(res, await listPublicHelpArticles(res.locals.query));
  });
  router.get("/help/articles/:slug", limit, database, bySlug, query(), async (req, res) => {
    sendData(res, await getPublicHelpArticle(res.locals.params.slug));
  });
  return router;
}

/** Mounted under `/api/v1`. Scopes auth/database middleware strictly to engagement prefixes. */
export function customerEngagementRoutes(cookies, config, protect, { limitScale = 1 } = {}) {
  const router = Router();
  const writeLimit = ipRateLimit(30 * limitScale, minute);
  const maxBytes = config.engagement?.supportAttachmentMaxBytes ?? 5_242_880;
  const picture = express.raw({ type: contentTypes, limit: maxBytes, inflate: false });

  const me = Router();
  me.use(...protect);
  const rev = Router();
  rev.use(...protect);
  const sup = Router();
  sup.use(...protect);

  // Verified customer reviews.
  me.get("/review-eligibility", query(), async (req, res) => sendData(res, await getReviewEligibility(req.auth.user.id)));
  me.get("/reviews", query(), async (req, res) => sendData(res, await listOwnReviews(req.auth.user.id)));
  me.post("/reviews", writeLimit, cookies.csrf, body(schema.reviewCreateBody), async (req, res) => {
    sendData(res.status(201), await submitVerifiedReview(req.auth.user.id, res.locals.body, config));
  });
  me.patch("/reviews/:id", writeLimit, cookies.csrf, byId, body(schema.reviewEditBody), async (req, res) => {
    sendData(res, await editOwnReview(req.auth.user.id, res.locals.params.id, res.locals.body));
  });
  me.delete("/reviews/:id", writeLimit, cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await withdrawOwnReview(req.auth.user.id, res.locals.params.id));
  });
  rev.post("/:id/report", writeLimit, cookies.csrf, byId, body(schema.reviewReportBody), async (req, res) => {
    sendData(res, await reportReview(req.auth.user.id, res.locals.params.id, res.locals.body));
  });
  rev.post("/:id/helpful", writeLimit, cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await toggleHelpfulVote(req.auth.user.id, res.locals.params.id));
  });

  // Persistent in-app notifications & optional Web Push registration.
  me.get("/notifications", query(schema.notificationsQuery), async (req, res) => {
    const { data, meta } = await listNotifications(req.auth.user.id, res.locals.query);
    sendData(res, data, meta);
  });
  me.get("/notifications/unread-count", query(), async (req, res) => {
    sendData(res, await getUnreadNotificationCount(req.auth.user.id));
  });
  me.post("/notifications/:id/read", cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await markNotificationRead(req.auth.user.id, res.locals.params.id));
  });
  me.post("/notifications/read-all", cookies.csrf, body(schema.markAllReadBody), async (req, res) => {
    sendData(res, await markAllNotificationsRead(req.auth.user.id, res.locals.body.before));
  });
  me.post("/push-subscriptions", writeLimit, cookies.csrf, body(schema.pushSubscribeBody), async (req, res) => {
    sendData(res.status(201), await registerPushSubscription(req.auth.user.id, res.locals.body, config));
  });
  me.delete("/push-subscriptions", writeLimit, cookies.csrf, body(schema.pushUnsubscribeBody), async (req, res) => {
    sendData(res, await removePushSubscription(req.auth.user.id, res.locals.body));
  });

  // Customer support tickets & strictly separated customer-visible messages.
  sup.get("/tickets", query(schema.customerTicketsQuery), async (req, res) => {
    const { data, meta } = await listOwnTickets(req.auth.user.id, res.locals.query);
    sendData(res, data, meta);
  });
  sup.post("/tickets", writeLimit, cookies.csrf, body(schema.ticketCreateBody), async (req, res) => {
    sendData(res.status(201), await createSupportTicket(req.auth.user.id, res.locals.body, config));
  });
  sup.get("/tickets/:id", byId, query(), async (req, res) => sendData(res, await getOwnTicket(req.auth.user.id, res.locals.params.id)));
  sup.get("/tickets/:id/messages", byId, query(schema.ticketMessagesQuery), async (req, res) => {
    const { data, meta } = await listTicketMessages(req.auth.user.id, res.locals.params.id, res.locals.query, { isStaff: false });
    sendData(res, data, meta);
  });
  sup.post("/tickets/:id/messages", writeLimit, cookies.csrf, byId, body(schema.ticketMessageBody), async (req, res) => {
    sendData(res.status(201), await postCustomerMessage(req.auth.user.id, res.locals.params.id, res.locals.body));
  });
  sup.post("/tickets/:id/reopen", writeLimit, cookies.csrf, byId, body(schema.ticketReopenBody), async (req, res) => {
    sendData(res, await reopenOwnTicket(req.auth.user.id, res.locals.params.id, res.locals.body));
  });
  sup.post("/tickets/:id/attachments", writeLimit, cookies.csrf, byId, query(schema.attachmentQuery), picture, async (req, res) => {
    const type = req.is(contentTypes) || req.get("content-type");
    const saved = await uploadTicketAttachment(req.auth.user.id, res.locals.params.id, req.body, { type, name: res.locals.query.name }, config);
    sendData(res.status(201), saved);
  });
  sup.get("/tickets/:id/attachments/:attachmentId", byAttach, query(), async (req, res) => {
    const { filename, mimeType, data } = await downloadTicketAttachment(req.auth.user.id, res.locals.params.id, res.locals.params.attachmentId);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(filename).type(mimeType).send(data);
  });

  router.use("/users/me", me);
  router.use("/reviews", rev);
  router.use("/support", sup);

  return router;
}

/** Mounted under `/api/v1/admin` behind `requireRole(roles.admin)` and `attachStaffContext()`. */
export function adminEngagementRoutes(cookies, config) {
  const router = Router();
  const ctx = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });

  // Reviews moderation & official responses.
  router.get("/reviews/queue", requirePermission("reviews.moderate"), query(schema.adminReviewsQuery), async (req, res) => {
    const { data, meta } = await listModeration(res.locals.query);
    sendData(res, data, meta);
  });
  router.post("/reviews/:id/moderate", requirePermission("reviews.moderate"), cookies.csrf, byId, body(schema.adminReviewModerateBody), async (req, res) => {
    sendData(res, await moderateReview(res.locals.params.id, res.locals.body.status, { ...ctx(req, res), reason: res.locals.body.reason }));
  });
  router.post("/reviews/:id/reply", requirePermission("reviews.moderate"), cookies.csrf, byId, body(schema.adminReviewReplyBody), async (req, res) => {
    sendData(res, await replyToReview(res.locals.params.id, res.locals.body.text, ctx(req, res)));
  });

  // Support ticket queue & staff replies/internal notes.
  router.get("/support/tickets", requirePermission("support.read"), query(schema.adminTicketsQuery), async (req, res) => {
    const { data, meta } = await listAdminTickets(res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/support/tickets/:id", requirePermission("support.read"), byId, query(), async (req, res) => {
    sendData(res, await getAdminTicket(res.locals.params.id));
  });
  router.post("/support/tickets/:id/assign", requirePermission("support.manage"), cookies.csrf, byId, body(schema.adminTicketAssignBody), async (req, res) => {
    sendData(res, await assignTicket(res.locals.params.id, res.locals.body, ctx(req, res)));
  });
  router.post("/support/tickets/:id/reply", requirePermission("support.manage"), cookies.csrf, byId, body(schema.ticketMessageBody), async (req, res) => {
    sendData(res.status(201), await postStaffReply(res.locals.params.id, res.locals.body, ctx(req, res), config));
  });
  router.post("/support/tickets/:id/note", requirePermission("support.internal_note"), cookies.csrf, byId, body(schema.ticketMessageBody), async (req, res) => {
    sendData(res.status(201), await postInternalNote(res.locals.params.id, res.locals.body, ctx(req, res)));
  });
  router.post("/support/tickets/:id/transition", requirePermission("support.manage"), cookies.csrf, byId, body(schema.adminTicketTransitionBody), async (req, res) => {
    sendData(res, await transitionTicket(res.locals.params.id, res.locals.body, ctx(req, res), config));
  });
  router.get("/support/tickets/:id/attachments/:attachmentId", requirePermission("support.read"), byAttach, query(), async (req, res) => {
    const { filename, mimeType, data } = await downloadTicketAttachment(req.auth.user.id, res.locals.params.id, res.locals.params.attachmentId, { isStaff: true });
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(filename).type(mimeType).send(data);
  });

  // Help center management.
  router.get("/help/articles", requirePermission("help.read"), query(schema.adminHelpQuery), async (req, res) => {
    const { data, meta } = await listAdminHelpArticles(res.locals.query);
    sendData(res, data, meta);
  });
  router.post("/help/articles", requirePermission("help.write"), cookies.csrf, body(schema.helpArticleCreateBody), async (req, res) => {
    sendData(res.status(201), await saveHelpArticle(null, res.locals.body, ctx(req, res)));
  });
  router.patch("/help/articles/:id", requirePermission("help.write"), cookies.csrf, byId, body(schema.helpArticleUpdateBody), async (req, res) => {
    sendData(res, await saveHelpArticle(res.locals.params.id, res.locals.body, ctx(req, res)));
  });
  router.post("/help/articles/:id/publish", requirePermission("help.publish"), cookies.csrf, byId, body(schema.helpArticlePublishBody), async (req, res) => {
    sendData(res, await publishHelpArticle(res.locals.params.id, res.locals.body, ctx(req, res)));
  });

  // Notification delivery monitoring & safe retry.
  router.get("/notifications/deliveries", requirePermission("notifications.read"), query(schema.deliveriesQuery), async (req, res) => {
    const { data, meta } = await listDeliveryAttempts(res.locals.query);
    sendData(res, data, meta);
  });
  router.post("/notifications/deliveries/:id/retry", requirePermission("notifications.manage"), cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await retryDeliveryAttempt(res.locals.params.id, ctx(req, res)));
  });

  // Engagement analytics summary.
  router.get("/analytics/engagement", requirePermission("analytics.read"), query(), async (req, res) => {
    sendData(res, await getEngagementAnalytics());
  });

  return router;
}
