import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  HelpArticle, NotificationDeliveryAttempt, Order, Review, Subscription, SupportAttachment, SupportTicket, TicketEvent,
  TicketMessage, User,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { supportTransitions } from "../utils/engagement-fields.js";
import { escapePattern, pageMeta } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { normalizeImage } from "./media.js";
import { emitNotificationEvent } from "./notifications.js";

/* ---------- Pure helpers (exported for unit tests) ---------- */

export function assertTicketTransition(from, to) {
  if (!supportTransitions[from]?.includes(to)) {
    throw new AppError(409, "INVALID_TICKET_TRANSITION", `Cannot move ticket from ${from} to ${to}.`);
  }
}

export function defaultPriorityForCategory(category) {
  if (category === "product_quality") return "high";
  if (category === "missing_ingredient" || category === "payment_issue" || category === "refund_issue") return "medium";
  return "medium";
}

/* ---------- Views (strictly separating internal notes!) ---------- */

const ticketView = (t, extra = {}) => ({
  id: String(t._id),
  ticketRef: t.ticketRef,
  subject: t.subject,
  category: t.category,
  priority: t.priority,
  status: t.status,
  escalated: Boolean(t.escalated),
  orderNumber: t.orderNumber ?? null,
  subscriptionId: t.subscription ? String(t.subscription) : null,
  firstPublicReplyAt: t.firstPublicReplyAt ?? null,
  resolvedAt: t.resolvedAt ?? null,
  closedAt: t.closedAt ?? null,
  resolutionReason: t.resolutionReason ?? null,
  version: t.__v ?? 0,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
  ...extra,
});

const messageView = (m, names = new Map()) => ({
  id: String(m._id),
  authorRole: m.authorRole,
  authorName: m.authorRole === "STAFF" ? (names.get(String(m.author)) ?? "FOODBOX Support") : (names.get(String(m.author)) ?? "You"),
  internal: Boolean(m.internal),
  body: m.body,
  createdAt: m.createdAt,
});

/* ---------- Customer Ticket Endpoints ---------- */

export async function createSupportTicket(userId, input, config) {
  let order = null;
  if (input.orderNumber) {
    order = await Order.findOne({ user: userId, orderNumber: input.orderNumber }).select("_id orderNumber").lean();
    if (!order) throw new AppError(404, "NOT_FOUND", "Referenced order was not found on your account.");
  }
  let subscription = null;
  if (input.subscriptionId) {
    subscription = await Subscription.findOne({ _id: input.subscriptionId, user: userId }).select("_id").lean();
    if (!subscription) throw new AppError(404, "NOT_FOUND", "Referenced subscription was not found on your account.");
  }
  const priority = defaultPriorityForCategory(input.category);
  const ticket = await commerceTransaction(async (session) => {
    const [created] = await SupportTicket.create([{
      user: userId,
      ...(order && { order: order._id, orderNumber: order.orderNumber }),
      ...(subscription && { subscription: subscription._id }),
      subject: input.subject,
      category: input.category,
      priority,
      escalated: input.category === "product_quality",
      status: "OPEN",
    }], { session });
    await TicketMessage.create([{
      ticket: created._id,
      author: userId,
      authorRole: "CUSTOMER",
      internal: false,
      body: input.body,
      ...(input.operationKey && { operationKey: input.operationKey }),
    }], { session });
    await TicketEvent.create([{
      ticket: created._id, to: "OPEN", actor: userId, actorRole: "CUSTOMER",
      reason: "Ticket created", ...(input.operationKey && { operationKey: input.operationKey }),
    }], { session });
    return created;
  });

  await emitNotificationEvent({
    eventKey: `ticket:created:${ticket.ticketRef}`,
    type: "TICKET_CREATED",
    category: "support",
    resourceType: "SUPPORT_TICKET",
    resourceRef: ticket.ticketRef,
    userId,
    title: `Support ticket ${ticket.ticketRef} received`,
    body: `We recorded your request: ${ticket.subject}.`,
    href: `/account/support/${ticket._id}`,
  }, config);
  return ticketView(ticket);
}

export async function listOwnTickets(userId, { status, page = 1, limit = 20 }) {
  const filter = { user: userId, ...(status && { status }) };
  const [rows, total] = await Promise.all([
    SupportTicket.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SupportTicket.countDocuments(filter),
  ]);
  return { data: rows.map((t) => ticketView(t)), meta: pageMeta(page, limit, total) };
}

export async function getOwnTicket(userId, id) {
  const ticket = await SupportTicket.findOne({ _id: id, user: userId }).lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const [messages, events, attachments] = await Promise.all([
    // Internal notes MUST NEVER be returned to customers.
    TicketMessage.find({ ticket: ticket._id, internal: false }).sort({ createdAt: 1 }).limit(100).lean(),
    TicketEvent.find({ ticket: ticket._id }).sort({ createdAt: 1 }).limit(50).lean(),
    SupportAttachment.find({ ticket: ticket._id }).select("filename sizeBytes mimeType createdAt expiresAt").lean(),
  ]);
  const staffIds = messages.filter((m) => m.authorRole === "STAFF").map((m) => m.author);
  const names = staffIds.length
    ? new Map((await User.find({ _id: { $in: staffIds } }).select("name").lean()).map((u) => [String(u._id), u.name]))
    : new Map();
  return ticketView(ticket, {
    messages: messages.map((m) => messageView(m, names)),
    events: events.map((e) => ({ from: e.from ?? null, to: e.to, actorRole: e.actorRole, reason: e.reason ?? null, at: e.createdAt })),
    attachments: attachments.map((a) => ({ id: String(a._id), filename: a.filename, sizeBytes: a.sizeBytes, createdAt: a.createdAt, expiresAt: a.expiresAt })),
  });
}

export async function listTicketMessages(userId, ticketId, { page = 1, limit = 50 }, { isStaff = false } = {}) {
  const filter = isStaff ? { _id: ticketId } : { _id: ticketId, user: userId };
  const ticket = await SupportTicket.findOne(filter).select("_id").lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const msgFilter = isStaff ? { ticket: ticket._id } : { ticket: ticket._id, internal: false };
  const [rows, total] = await Promise.all([
    TicketMessage.find(msgFilter).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    TicketMessage.countDocuments(msgFilter),
  ]);
  const authorIds = [...new Set(rows.map((r) => String(r.author)))];
  const names = new Map((await User.find({ _id: { $in: authorIds } }).select("name").lean()).map((u) => [String(u._id), u.name]));
  return { data: rows.map((m) => messageView(m, names)), meta: pageMeta(page, limit, total) };
}

export async function postCustomerMessage(userId, ticketId, { body, operationKey }) {
  const ticket = await SupportTicket.findOne({ _id: ticketId, user: userId });
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  if (ticket.status === "CLOSED") {
    throw new AppError(409, "INVALID_TICKET_TRANSITION", "Closed tickets must be reopened before replying.");
  }
  try {
    const message = await TicketMessage.create({
      ticket: ticket._id, author: userId, authorRole: "CUSTOMER", internal: false, body,
      ...(operationKey && { operationKey }),
    });
    if (ticket.status === "WAITING_FOR_CUSTOMER") {
      const from = ticket.status;
      ticket.status = "IN_PROGRESS";
      await ticket.save();
      await TicketEvent.create({ ticket: ticket._id, from, to: "IN_PROGRESS", actor: userId, actorRole: "CUSTOMER", reason: "Customer replied" });
    } else {
      ticket.updatedAt = new Date();
      await ticket.save();
    }
    return messageView(message);
  } catch (error) {
    if (error.code === 11000 && operationKey) {
      const existing = await TicketMessage.findOne({ ticket: ticket._id, author: userId, operationKey }).lean();
      if (existing) return messageView(existing);
    }
    throw error;
  }
}

export async function reopenOwnTicket(userId, ticketId, { reason }) {
  return commerceTransaction(async (session) => {
    const ticket = await SupportTicket.findOne({ _id: ticketId, user: userId }).session(session);
    if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
    assertTicketTransition(ticket.status, "REOPENED");
    const from = ticket.status;
    ticket.status = "REOPENED";
    ticket.resolvedAt = undefined;
    ticket.closedAt = undefined;
    await ticket.save({ session });
    await TicketEvent.create([{ ticket: ticket._id, from, to: "REOPENED", actor: userId, actorRole: "CUSTOMER", reason }], { session });
    return ticketView(ticket);
  });
}

/* ---------- Private Support Attachments ---------- */

export async function uploadTicketAttachment(actorId, ticketId, buffer, { type, name }, config, { isStaff = false } = {}) {
  if (!config?.engagement?.supportAttachmentsEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Private support attachments are disabled in this environment.");
  }
  const ticket = await SupportTicket.findOne(isStaff ? { _id: ticketId } : { _id: ticketId, user: actorId }).select("_id").lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const maxBytes = config.engagement.supportAttachmentMaxBytes ?? 5_242_880;
  const clean = await normalizeImage(buffer, { type, name, maxBytes });
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "evidence.webp";
  const expiresAt = new Date(Date.now() + 90 * 86_400_000);
  const doc = await SupportAttachment.create({
    ticket: ticket._id, uploadedBy: actorId, filename: safeName.replace(/\.[^.]+$/, ".webp"),
    mimeType: "image/webp", sizeBytes: clean.bytes, width: clean.width, height: clean.height,
    data: clean.data, expiresAt,
  });
  return { id: String(doc._id), filename: doc.filename, sizeBytes: doc.sizeBytes, mimeType: doc.mimeType, expiresAt };
}

export async function downloadTicketAttachment(actorId, ticketId, attachmentId, { isStaff = false } = {}) {
  const ticket = await SupportTicket.findOne(isStaff ? { _id: ticketId } : { _id: ticketId, user: actorId }).select("_id").lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const attachment = await SupportAttachment.findOne({ _id: attachmentId, ticket: ticket._id }).select("+data").lean();
  if (!attachment || !attachment.data) throw new AppError(404, "NOT_FOUND", "Attachment was not found.");
  return { filename: attachment.filename, mimeType: attachment.mimeType, data: attachment.data };
}

/* ---------- Admin Support Operations ---------- */

export async function listAdminTickets({ status, category, priority, assignedTo, q, page = 1, limit = 25 }) {
  const filter = {
    ...(status && { status }),
    ...(category && { category }),
    ...(priority && { priority }),
    ...(assignedTo && { assignedTo }),
    ...(q && { $or: [{ ticketRef: { $regex: escapePattern(q.toUpperCase()) } }, { subject: { $regex: escapePattern(q), $options: "i" } }] }),
  };
  const [rows, total] = await Promise.all([
    SupportTicket.find(filter).sort({ escalated: -1, updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    SupportTicket.countDocuments(filter),
  ]);
  const userIds = [...new Set(rows.flatMap((r) => [r.user, r.assignedTo].filter(Boolean).map(String)))];
  const users = new Map((await User.find({ _id: { $in: userIds } }).select("name email").lean()).map((u) => [String(u._id), u]));
  return {
    data: rows.map((t) => ticketView(t, {
      customer: users.get(String(t.user)) ? { id: String(t.user), name: users.get(String(t.user)).name, email: users.get(String(t.user)).email } : null,
      assignedTo: t.assignedTo && users.get(String(t.assignedTo)) ? { id: String(t.assignedTo), name: users.get(String(t.assignedTo)).name } : null,
    })),
    meta: pageMeta(page, limit, total),
  };
}

export async function getAdminTicket(id) {
  const ticket = await SupportTicket.findById(id).lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const [messages, events, attachments, customer] = await Promise.all([
    TicketMessage.find({ ticket: ticket._id }).sort({ createdAt: 1 }).limit(200).lean(),
    TicketEvent.find({ ticket: ticket._id }).sort({ createdAt: 1 }).limit(100).lean(),
    SupportAttachment.find({ ticket: ticket._id }).select("filename sizeBytes mimeType createdAt expiresAt").lean(),
    User.findById(ticket.user).select("name email").lean(),
  ]);
  const authorIds = [...new Set(messages.map((m) => String(m.author)))];
  const names = new Map((await User.find({ _id: { $in: authorIds } }).select("name").lean()).map((u) => [String(u._id), u.name]));
  return ticketView(ticket, {
    customer: customer ? { id: String(customer._id), name: customer.name, email: customer.email } : null,
    messages: messages.map((m) => messageView(m, names)),
    events: events.map((e) => ({ from: e.from ?? null, to: e.to, actorRole: e.actorRole, reason: e.reason ?? null, at: e.createdAt })),
    attachments: attachments.map((a) => ({ id: String(a._id), filename: a.filename, sizeBytes: a.sizeBytes, createdAt: a.createdAt, expiresAt: a.expiresAt })),
  });
}

export async function assignTicket(id, { version, assignedTo, priority, reason }, context) {
  return commerceTransaction(async (session) => {
    const ticket = await SupportTicket.findById(id).session(session);
    if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
    if ((ticket.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "Ticket was updated elsewhere. Reload and try again.");
    ticket.assignedTo = assignedTo ?? undefined;
    if (priority) ticket.priority = priority;
    await ticket.save({ session });
    await recordAudit(session, context, {
      resourceType: "SUPPORT_TICKET", action: "ASSIGNED", resource: ticket._id, label: ticket.ticketRef,
      fields: ["assignedTo", ...(priority ? ["priority"] : [])], reason, outcome: "SUCCESS",
    });
    return ticketView(ticket);
  });
}

export async function postStaffReply(id, { body, operationKey }, context, config) {
  const ticket = await SupportTicket.findById(id);
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const message = await TicketMessage.create({
    ticket: ticket._id, author: context.actor, authorRole: "STAFF", internal: false, body,
    ...(operationKey && { operationKey }),
  });
  if (!ticket.firstPublicReplyAt) ticket.firstPublicReplyAt = new Date();
  if (ticket.status === "OPEN" || ticket.status === "REOPENED") ticket.status = "WAITING_FOR_CUSTOMER";
  await ticket.save();
  await recordAudit(null, context, {
    resourceType: "SUPPORT_TICKET", action: "REPLIED", resource: ticket._id, label: ticket.ticketRef, fields: ["messages"], outcome: "SUCCESS",
  });
  await emitNotificationEvent({
    eventKey: `ticket:reply:${message._id}`,
    type: "TICKET_REPLIED",
    category: "support",
    resourceType: "SUPPORT_TICKET",
    resourceRef: ticket.ticketRef,
    userId: ticket.user,
    title: `New reply on ticket ${ticket.ticketRef}`,
    body: `FOODBOX Support replied to "${ticket.subject}".`,
    href: `/account/support/${ticket._id}`,
  }, config);
  return messageView(message);
}

/** Internal notes NEVER emit customer notifications and are NEVER returned by customer endpoints. */
export async function postInternalNote(id, { body, operationKey }, context) {
  const ticket = await SupportTicket.findById(id).select("_id ticketRef").lean();
  if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
  const note = await TicketMessage.create({
    ticket: ticket._id, author: context.actor, authorRole: "STAFF", internal: true, body,
    ...(operationKey && { operationKey }),
  });
  return messageView(note);
}

export async function transitionTicket(id, { version, status, reason }, context, config) {
  const updated = await commerceTransaction(async (session) => {
    const ticket = await SupportTicket.findById(id).session(session);
    if (!ticket) throw new AppError(404, "NOT_FOUND", "Support ticket was not found.");
    if ((ticket.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "Ticket was updated elsewhere. Reload and try again.");
    assertTicketTransition(ticket.status, status);
    const from = ticket.status;
    ticket.status = status;
    if (status === "RESOLVED") {
      ticket.resolvedAt = new Date();
      ticket.resolutionReason = reason;
    } else if (status === "CLOSED") {
      ticket.closedAt = new Date();
    }
    await ticket.save({ session });
    await TicketEvent.create([{ ticket: ticket._id, from, to: status, actor: context.actor, actorRole: "STAFF", reason }], { session });
    await recordAudit(session, context, {
      resourceType: "SUPPORT_TICKET", action: "STATUS_CHANGED", resource: ticket._id, label: ticket.ticketRef,
      fields: ["status"], reason, outcome: "SUCCESS",
    });
    return ticket;
  });

  if (["RESOLVED", "REOPENED", "WAITING_FOR_CUSTOMER"].includes(status)) {
    await emitNotificationEvent({
      eventKey: `ticket:status:${updated._id}:${status}:${updated.__v}`,
      type: `TICKET_${status}`,
      category: "support",
      resourceType: "SUPPORT_TICKET",
      resourceRef: updated.ticketRef,
      userId: updated.user,
      title: `Ticket ${updated.ticketRef}: ${status.replaceAll("_", " ").toLowerCase()}`,
      body: `Status updated for "${updated.subject}".`,
      href: `/account/support/${updated._id}`,
    }, config);
  }
  return ticketView(updated);
}

/* ---------- Help Center Articles ---------- */

const articleView = (a) => ({
  id: String(a._id),
  title: a.title,
  slug: a.slug,
  category: a.category,
  summary: a.summary ?? null,
  body: a.body,
  status: a.status,
  publishedAt: a.publishedAt ?? null,
  version: a.__v ?? 0,
  updatedAt: a.updatedAt,
});

export async function listPublicHelpArticles({ category, q }) {
  const filter = {
    status: "published",
    ...(category && { category }),
    ...(q && {
      $or: [
        { title: { $regex: escapePattern(q), $options: "i" } },
        { summary: { $regex: escapePattern(q), $options: "i" } },
        { body: { $regex: escapePattern(q), $options: "i" } },
      ],
    }),
  };
  const docs = await HelpArticle.find(filter).sort({ category: 1, title: 1 }).limit(100).lean();
  return docs.map(({ body: _b, ...rest }) => ({ ...articleView(rest), body: _b }));
}

export async function getPublicHelpArticle(slug) {
  const doc = await HelpArticle.findOne({ slug, status: "published" }).lean();
  if (!doc) throw new AppError(404, "NOT_FOUND", "Help article was not found.");
  return articleView(doc);
}

export async function listAdminHelpArticles({ status, category, q, page = 1, limit = 25 }) {
  const filter = {
    ...(status && { status }),
    ...(category && { category }),
    ...(q && { title: { $regex: escapePattern(q), $options: "i" } }),
  };
  const [docs, total] = await Promise.all([
    HelpArticle.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    HelpArticle.countDocuments(filter),
  ]);
  return { data: docs.map(articleView), meta: pageMeta(page, limit, total) };
}

export async function saveHelpArticle(id, input, context) {
  if (!id) {
    try {
      const created = await HelpArticle.create({ ...input, status: "draft", updatedBy: context.actor });
      await recordAudit(null, context, {
        resourceType: "HELP_ARTICLE", action: "CREATED", resource: created._id, label: created.title, outcome: "SUCCESS",
      });
      return articleView(created);
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "CONFLICT", "An article with that slug already exists.");
      throw error;
    }
  }
  const { version, ...fields } = input;
  const article = await HelpArticle.findById(id);
  if (!article) throw new AppError(404, "NOT_FOUND", "Help article was not found.");
  if ((article.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "Article was edited elsewhere. Reload and try again.");
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) article.set(k, v === null ? undefined : v);
  }
  article.updatedBy = context.actor;
  await article.save();
  await recordAudit(null, context, {
    resourceType: "HELP_ARTICLE", action: "UPDATED", resource: article._id, label: article.title, fields: Object.keys(fields), outcome: "SUCCESS",
  });
  return articleView(article);
}

export async function publishHelpArticle(id, { version }, context) {
  const article = await HelpArticle.findById(id);
  if (!article) throw new AppError(404, "NOT_FOUND", "Help article was not found.");
  if ((article.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "Article was edited elsewhere. Reload and try again.");
  if (!article.title || !article.body || article.body.length < 10) {
    throw new AppError(422, "PUBLICATION_BLOCKED", "Article needs a title and body before publishing.");
  }
  article.status = "published";
  article.publishedAt = new Date();
  article.updatedBy = context.actor;
  await article.save();
  await recordAudit(null, context, {
    resourceType: "HELP_ARTICLE", action: "PUBLISHED", resource: article._id, label: article.title, fields: ["status"], outcome: "SUCCESS",
  });
  return articleView(article);
}

/* ---------- Support & Engagement Analytics ---------- */

export async function getEngagementAnalytics() {
  const [reviewCounts, deliveryCounts, ticketCounts, repliedTickets, resolvedTickets] = await Promise.all([
    Review.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    NotificationDeliveryAttempt.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    SupportTicket.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    SupportTicket.find({ firstPublicReplyAt: { $exists: true } }).select("createdAt firstPublicReplyAt").limit(500).lean(),
    SupportTicket.find({ resolvedAt: { $exists: true } }).select("createdAt resolvedAt").limit(500).lean(),
  ]);
  const avgMins = (rows, endKey) => (rows.length
    ? Math.round((rows.reduce((sum, r) => sum + Math.max(0, (r[endKey] - r.createdAt) / 60_000), 0) / rows.length) * 10) / 10
    : null);
  return {
    reviewsByStatus: Object.fromEntries(reviewCounts.map((r) => [r._id, r.count])),
    notificationDeliveriesByStatus: Object.fromEntries(deliveryCounts.map((d) => [d._id, d.count])),
    ticketsByStatus: Object.fromEntries(ticketCounts.map((t) => [t._id, t.count])),
    avgFirstPublicReplyMinutes: avgMins(repliedTickets, "firstPublicReplyAt"),
    avgResolutionMinutes: avgMins(resolvedTickets, "resolvedAt"),
  };
}
