import { isIP } from "node:net";
import {
  CommunicationConsent, Notification, NotificationDeliveryAttempt, NotificationEvent, PushSubscription, User,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { pageMeta } from "./admin-records.js";
import { recordAudit } from "./audit.js";

/*
 * Event-driven notification inbox, delivery attempt ledger, and SSRF-safe optional Web Push registration.
 * Notification failures never roll back commercial mutations (orders, payments, deliveries).
 */

const BLOCKED_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"]);

function isPrivateIpv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function isPrivateIpv6(rawHost) {
  const host = rawHost.toLowerCase();
  if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return true;
  if (host.startsWith("::ffff:")) {
    const tail = host.slice("::ffff:".length);
    if (isIP(tail) === 4) return isPrivateIpv4(tail);
    const hexPair = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexPair) {
      const hi = parseInt(hexPair[1], 16), lo = parseInt(hexPair[2], 16);
      return isPrivateIpv4(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
  }
  return false;
}

/**
 * Validates push subscription endpoints strictly against HTTPS and private/loopback/link-local SSRF targets.
 * Exported for unit testing.
 */
export function validatePushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new AppError(422, "UNSAFE_PUSH_ENDPOINT", "Push endpoint URL is invalid.");
  }
  if (url.protocol !== "https:") {
    throw new AppError(422, "UNSAFE_PUSH_ENDPOINT", "Push endpoints must use HTTPS.");
  }
  const rawHost = url.hostname.toLowerCase();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (BLOCKED_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localhost")) {
    throw new AppError(422, "UNSAFE_PUSH_ENDPOINT", "Push endpoint host is not allowed.");
  }
  const ipKind = isIP(host);
  if (ipKind === 4 && isPrivateIpv4(host)) {
    throw new AppError(422, "UNSAFE_PUSH_ENDPOINT", "Private network push endpoints are not allowed.");
  }
  if (ipKind === 6 && isPrivateIpv6(host)) {
    throw new AppError(422, "UNSAFE_PUSH_ENDPOINT", "Private IPv6 push endpoints are not allowed.");
  }
  return url.href;
}

/**
 * Persists a durable outbox event and in-app notification idempotently by `eventKey + user`.
 * Optional email attempts respect feature flags and user communication consent.
 */
export async function emitNotificationEvent({
  eventKey, type, category, resourceType, resourceRef, userId, title, body, href, optional = false,
}, config) {
  try {
    await NotificationEvent.updateOne(
      { eventKey },
      { $setOnInsert: { eventKey, type, category, resourceType, resourceRef, payload: { title, ...(href && { href }) }, processedAt: new Date() } },
      { upsert: true },
    );

    // Optional reminders check explicit consent immediately before creating/sending.
    if (optional) {
      const consent = await CommunicationConsent.findOne({ user: userId }).lean();
      if (category === "subscription" && !consent?.subscriptionReminders) {
        await NotificationDeliveryAttempt.updateOne(
          { eventKey, user: userId, channel: "email" },
          { $setOnInsert: { eventKey, user: userId, channel: "email", category, status: "SUPPRESSED", suppressedReason: "NO_REMINDER_CONSENT" } },
          { upsert: true },
        );
        return { suppressed: true };
      }
    }

    await Notification.updateOne(
      { user: userId, eventKey },
      { $setOnInsert: { user: userId, eventKey, category, title: title.slice(0, 140), body: body.slice(0, 400), ...(href && { href }) } },
      { upsert: true },
    );

    await NotificationDeliveryAttempt.updateOne(
      { eventKey, user: userId, channel: "in_app" },
      { $setOnInsert: { eventKey, user: userId, channel: "in_app", category, status: "PROVIDER_ACCEPTED", acceptedAt: new Date(), subject: title.slice(0, 180) } },
      { upsert: true },
    );

    if (config?.engagement?.notificationsEmailEnabled) {
      await NotificationDeliveryAttempt.updateOne(
        { eventKey, user: userId, channel: "email" },
        { $setOnInsert: { eventKey, user: userId, channel: "email", category, status: "QUEUED", nextRunAt: new Date(), subject: title.slice(0, 180) } },
        { upsert: true },
      );
    }
    return { created: true };
  } catch {
    // Notification failures must never fail the parent commercial transaction.
    return { created: false };
  }
}

export async function listNotifications(userId, { category, unreadOnly, page = 1, limit = 20 }) {
  const filter = {
    user: userId,
    ...(category && { category }),
    ...(unreadOnly === "true" && { readAt: { $exists: false } }),
  };
  const [rows, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
  ]);
  return {
    data: rows.map((n) => ({
      id: String(n._id),
      category: n.category,
      title: n.title,
      body: n.body,
      href: n.href ?? null,
      readAt: n.readAt ?? null,
      createdAt: n.createdAt,
    })),
    meta: pageMeta(page, limit, total),
  };
}

export async function getUnreadNotificationCount(userId) {
  const unread = await Notification.countDocuments({ user: userId, readAt: { $exists: false } });
  return { unread };
}

export async function markNotificationRead(userId, id) {
  const now = new Date();
  const doc = await Notification.findOneAndUpdate(
    { _id: id, user: userId },
    { $set: { readAt: now } },
    { returnDocument: "after" },
  ).lean();
  if (!doc) throw new AppError(404, "NOT_FOUND", "Notification was not found.");
  return { id: String(doc._id), readAt: doc.readAt };
}

/** Server-side cutoff ensures notifications arriving concurrently remain unread. */
export async function markAllNotificationsRead(userId, before) {
  const cutoff = before ? new Date(before) : new Date();
  const result = await Notification.updateMany(
    { user: userId, readAt: { $exists: false }, createdAt: { $lte: cutoff } },
    { $set: { readAt: new Date() } },
  );
  return { markedRead: result.modifiedCount ?? 0, cutoff };
}

/* ---------- Optional Web Push Subscriptions ---------- */

export async function registerPushSubscription(userId, { endpoint, keys }, config) {
  if (!config?.engagement?.notificationsPushEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Web push notifications are disabled in this environment.");
  }
  const safeEndpoint = validatePushEndpoint(endpoint);
  await PushSubscription.updateOne(
    { user: userId, endpoint: safeEndpoint },
    { $set: { p256dh: keys.p256dh, auth: keys.auth, active: true }, $unset: { revokedAt: 1 } },
    { upsert: true },
  );
  return { subscribed: true };
}

export async function removePushSubscription(userId, { endpoint }) {
  await PushSubscription.updateOne(
    { user: userId, endpoint },
    { $set: { active: false, revokedAt: new Date() } },
  );
  return { removed: true };
}

/* ---------- Admin Delivery Attempts & Safe Retries ---------- */

export async function listDeliveryAttempts({ status, page = 1, limit = 25 }) {
  const filter = status ? { status } : {};
  const [rows, total] = await Promise.all([
    NotificationDeliveryAttempt.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    NotificationDeliveryAttempt.countDocuments(filter),
  ]);
  const userIds = rows.map((r) => r.user).filter(Boolean);
  const users = userIds.length
    ? new Map((await User.find({ _id: { $in: userIds } }).select("name").lean()).map((u) => [String(u._id), u.name]))
    : new Map();
  return {
    data: rows.map((d) => ({
      id: String(d._id),
      eventKey: d.eventKey,
      channel: d.channel,
      category: d.category,
      status: d.status,
      subject: d.subject ?? null,
      recipientName: users.get(String(d.user)) ?? "User",
      attempts: d.attempts,
      maxAttempts: d.maxAttempts,
      lastError: d.lastError ?? null,
      suppressedReason: d.suppressedReason ?? null,
      acceptedAt: d.acceptedAt ?? null,
      createdAt: d.createdAt,
    })),
    meta: pageMeta(page, limit, total),
  };
}

export async function retryDeliveryAttempt(id, context) {
  const attempt = await NotificationDeliveryAttempt.findById(id);
  if (!attempt) throw new AppError(404, "NOT_FOUND", "Delivery attempt was not found.");
  if (!["FAILED", "UNKNOWN", "EXPIRED"].includes(attempt.status)) {
    throw new AppError(409, "CONFLICT", "Only failed, unknown, or expired deliveries can be queued for retry.");
  }
  attempt.status = "QUEUED";
  attempt.nextRunAt = new Date();
  attempt.attempts = 0;
  await attempt.save();
  await recordAudit(null, context, {
    resourceType: "NOTIFICATION", action: "UPDATED", resource: attempt._id,
    label: `Retry queued (${attempt.channel})`, fields: ["status"], outcome: "SUCCESS",
  });
  return { id: String(attempt._id), status: attempt.status };
}
