import {
  AccountClosureRequest, Address, CheckoutSession, CommunicationConsent, DataExportRequest, EmailChangeRequest, Order, Payment, RecentReauth,
  Refund, Subscription, User, UserPreferences,
} from "../models/index.js";
import { accountStatus } from "../models/user.js";
import { opaqueToken, tokenDigest } from "../utils/auth-crypto.js";
import { AppError } from "../utils/app-error.js";
import { openRefundStatuses, uncollected } from "../utils/payment-fields.js";
import { endedSubscriptions } from "../utils/subscription-fields.js";
import { revokeAllSessions, transaction } from "./auth-sessions.js";
import { masked } from "./payment-reads.js";

/*
 * High-risk customer account operations: recent password reauthentication, verified email change,
 * owner-scoped personal data exports, and dependency-checked account closure requests.
 */

const emailChangeMinutes = 30;
const activeOrderStatuses = ["pending_payment", "confirmed", "preparing", "packed", "dispatched", "out_for_delivery", "exception"];

/* ---------- Recent reauthentication ---------- */

export async function reauthenticate(auth, { password }, passwords, config) {
  const user = await User.findById(auth.user.id).select("+passwordHash +sessionVersion");
  if (!user?.passwordHash) {
    throw new AppError(409, "PASSWORD_NOT_SET", "This account signs in with Google only. Password reauthentication is unavailable.");
  }
  const { correct } = await passwords.verify(user.passwordHash, password);
  if (!correct) {
    throw new AppError(401, "INVALID_CREDENTIALS", "The password is incorrect.");
  }
  const now = new Date();
  const ttlSeconds = config.account?.reauthTtlSeconds ?? 300;
  const expiresAt = new Date(+now + ttlSeconds * 1000);
  await RecentReauth.updateOne(
    { user: user._id, session: auth.record._id },
    { $set: { sessionVersion: user.sessionVersion ?? 0, method: "password", verifiedAt: now, expiresAt } },
    { upsert: true },
  );
  return { verifiedAt: now, expiresAt };
}

export async function requireRecentReauth(auth) {
  const proof = await RecentReauth.findOne({
    user: auth.user.id,
    session: auth.record.id,
    sessionVersion: auth.user.sessionVersion ?? 0,
    expiresAt: { $gt: new Date() },
  }).lean();
  if (!proof) {
    throw new AppError(403, "REAUTH_REQUIRED", "Confirm your password again before making this sensitive change.");
  }
  return proof;
}

/* ---------- Secure email address change ---------- */

export async function requestEmailChange(auth, { newEmail }, mailer, config) {
  if (!mailer?.available) {
    throw new AppError(503, "EMAIL_UNAVAILABLE", "Email delivery is not configured, so your login email cannot be changed right now.");
  }
  await requireRecentReauth(auth);
  if (newEmail === auth.user.email) {
    throw new AppError(422, "VALIDATION_ERROR", "Enter a different email address.");
  }
  const taken = await User.exists({ email: newEmail });
  if (taken) {
    throw new AppError(409, "CONFLICT", "This email address cannot be used.");
  }
  const token = opaqueToken();
  const expiresAt = new Date(Date.now() + emailChangeMinutes * 60_000);
  await EmailChangeRequest.updateOne(
    { user: auth.user.id },
    {
      $set: {
        oldEmail: auth.user.email,
        newEmail,
        tokenDigest: tokenDigest(token),
        sessionVersion: auth.user.sessionVersion ?? 0,
        expiresAt,
      },
      $unset: { usedAt: 1 },
    },
    { upsert: true },
  );
  const url = new URL("/account/profile", config.appOrigin);
  url.hash = new URLSearchParams({ emailChangeToken: token }).toString();
  mailer.send("email_change_verify", newEmail, { url: url.href, minutes: emailChangeMinutes });
  mailer.send("email_change_notice", auth.user.email, { newEmail });
  return { message: "Check your new email address for a confirmation link. Your login email has not changed yet.", expiresAt };
}

export async function confirmEmailChange(token, auth) {
  const digest = tokenDigest(token);
  const updated = await transaction(async (session) => {
    const request = await EmailChangeRequest.findOneAndDelete({
      tokenDigest: digest,
      usedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
      ...(auth && { user: auth.user.id }),
    }).session(session);
    if (!request) {
      throw new AppError(422, "INVALID_LINK", "This confirmation link is invalid, expired, or has already been used.");
    }
    const current = await User.findById(request.user).select("+sessionVersion").session(session);
    if (!current || current.status !== accountStatus.active || current.email !== request.oldEmail || (current.sessionVersion ?? 0) !== request.sessionVersion) {
      throw new AppError(409, "CONFLICT", "This email change request is no longer valid. Start a new request.");
    }
    if (await User.exists({ email: request.newEmail, _id: { $ne: current._id } }).session(session)) {
      throw new AppError(409, "CONFLICT", "This email address is already registered to another account.");
    }
    current.email = request.newEmail;
    current.emailVerifiedAt = new Date();
    current.sessionVersion = (current.sessionVersion ?? 0) + 1;
    await current.save({ session });
    await revokeAllSessions(current._id, "email_changed", session);
    await RecentReauth.deleteMany({ user: current._id }).session(session);
    return current;
  });
  return updated;
}

/* ---------- Personal data exports (owner-scoped allowlist) ---------- */

const requireExportEnabled = (config) => {
  if (!config.account?.dataExportEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Personal data exports are currently disabled.");
  }
};

export async function createDataExport(auth, config) {
  requireExportEnabled(config);
  await requireRecentReauth(auth);
  const userId = auth.user.id;
  const now = new Date();
  const ttlMinutes = config.account?.exportTtlMinutes ?? 60;
  const expiresAt = new Date(+now + ttlMinutes * 60_000);

  const [user, prefs, comms, addresses, orders, subscriptions] = await Promise.all([
    User.findById(userId).select("name email phone emailVerifiedAt role createdAt").lean(),
    UserPreferences.findOne({ user: userId }).select("dietTypes cuisines dietaryTags preferredServings preferredDeliveryTime updatedAt").lean(),
    CommunicationConsent.findOne({ user: userId }).select("promotionalEmail marketingEmail subscriptionReminders promotionalUpdatedAt marketingUpdatedAt remindersUpdatedAt").lean(),
    Address.find({ user: userId, archivedAt: { $exists: false } }).select("label labelName recipientName phone building line1 line2 locality landmark city state postalCode countryCode deliveryInstructions isDefault").limit(50).lean(),
    Order.find({ user: userId }).sort({ createdAt: -1 }).limit(200).select("orderNumber status paymentMethod pricing delivery.date delivery.label createdAt").lean(),
    Subscription.find({ user: userId }).sort({ createdAt: -1 }).limit(50).select("reference status billingMode frequency servings mealsPerBox startDate agreement.totalMinor createdAt").lean(),
  ]);
  const orderIds = orders.map(({ _id }) => _id);
  const orderNumberById = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
  const payments = orderIds.length
    ? await Payment.find({ order: { $in: orderIds } }).select("order status method amountMinor capturedMinor refundedMinor providerPaymentId createdAt").limit(200).lean()
    : [];

  // Strict allowlist: never include password hashes, tokens, secrets, or raw gateway payloads.
  const payload = {
    exportedAt: now.toISOString(),
    profile: {
      name: user.name,
      email: user.email,
      phone: user.phone ?? null,
      emailVerified: Boolean(user.emailVerifiedAt),
      role: user.role,
      createdAt: user.createdAt,
    },
    preferences: prefs ?? null,
    communicationConsent: comms ?? { promotionalEmail: false, marketingEmail: false, subscriptionReminders: false },
    addresses: addresses.map(({ _id, ...addr }) => addr),
    orders: orders.map(({ _id, ...order }) => order),
    subscriptions: subscriptions.map(({ _id, ...sub }) => sub),
    payments: payments.map((p) => ({
      orderNumber: orderNumberById.get(String(p.order)),
      status: p.status,
      method: p.method,
      amountMinor: p.amountMinor,
      capturedMinor: p.capturedMinor,
      refundedMinor: p.refundedMinor,
      ...(p.providerPaymentId && { reference: masked(p.providerPaymentId) }),
      createdAt: p.createdAt,
    })),
  };
  const sizeBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  const record = await DataExportRequest.create({
    user: userId,
    status: "READY",
    payload,
    sizeBytes,
    completedAt: now,
    expiresAt,
  });
  return {
    id: record.id,
    status: record.status,
    sizeBytes: record.sizeBytes,
    completedAt: record.completedAt,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
  };
}

export async function getDataExport(userId, exportId) {
  const record = await DataExportRequest.findOne({ _id: exportId, user: userId }).lean();
  if (!record) throw new AppError(404, "NOT_FOUND", "This export request was not found.");
  return {
    id: String(record._id),
    status: record.expiresAt <= new Date() ? "EXPIRED" : record.status,
    sizeBytes: record.sizeBytes ?? 0,
    ...(record.completedAt && { completedAt: record.completedAt }),
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
  };
}

export async function downloadDataExport(userId, exportId) {
  const record = await DataExportRequest.findOne({ _id: exportId, user: userId }).select("+payload").lean();
  if (!record) throw new AppError(404, "NOT_FOUND", "This export request was not found.");
  if (record.expiresAt <= new Date()) throw new AppError(409, "DOCUMENT_NOT_AVAILABLE", "This export has expired. Request a new one.");
  if (record.status !== "READY" || !record.payload) throw new AppError(409, "DOCUMENT_NOT_AVAILABLE", "This export is not ready.");
  return record.payload;
}

/* ---------- Account closure request (reviewable, non-destructive) ---------- */

export async function getClosureDependencies(userId) {
  const orders = await Order.find({ user: userId }).select("_id status").limit(500).lean();
  const orderIds = orders.map(({ _id }) => _id);
  const [activeOrders, openCheckouts, activeSubscriptions, pendingPayments, openRefunds] = await Promise.all([
    Order.countDocuments({ user: userId, status: { $in: activeOrderStatuses } }),
    CheckoutSession.countDocuments({ user: userId, status: "HELD", expiresAt: { $gt: new Date() } }),
    Subscription.countDocuments({ user: userId, status: { $nin: endedSubscriptions } }),
    orderIds.length
      ? Payment.countDocuments({ order: { $in: orderIds }, $or: [{ status: { $in: ["authorized", "reconciliation_required", ...uncollected] } }, { refundDueMinor: { $gt: 0 } }] })
      : 0,
    orderIds.length
      ? Refund.countDocuments({ order: { $in: orderIds }, status: { $in: openRefundStatuses } })
      : 0,
  ]);
  const blockers = [];
  if (activeOrders > 0) blockers.push("ACTIVE_ORDERS");
  if (openCheckouts > 0) blockers.push("OPEN_CHECKOUT");
  if (activeSubscriptions > 0) blockers.push("ACTIVE_SUBSCRIPTIONS");
  if (pendingPayments > 0) blockers.push("PENDING_PAYMENTS");
  if (openRefunds > 0) blockers.push("OPEN_REFUNDS");
  return blockers;
}

const closureView = (record) => record && ({
  id: String(record._id),
  status: record.status,
  ...(record.reason && { reason: record.reason }),
  blockers: record.blockers ?? [],
  confirmedAt: record.confirmedAt,
  ...(record.cancelledAt && { cancelledAt: record.cancelledAt }),
  createdAt: record.createdAt,
});

export async function getCurrentClosure(userId) {
  const record = await AccountClosureRequest.findOne({ user: userId }).sort({ createdAt: -1 }).lean();
  return closureView(record);
}

export async function requestAccountClosure(auth, { reason }, config) {
  if (!config.account?.closureEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Account closure requests are currently disabled.");
  }
  await requireRecentReauth(auth);
  const existing = await AccountClosureRequest.findOne({
    user: auth.user.id,
    status: { $in: ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"] },
  });
  if (existing) {
    throw new AppError(409, "CONFLICT", "You already have an open account closure request.");
  }
  const blockers = await getClosureDependencies(auth.user.id);
  const record = await AccountClosureRequest.create({
    user: auth.user.id,
    status: blockers.length ? "BLOCKED" : "READY_FOR_REVIEW",
    reason,
    blockers,
    confirmedAt: new Date(),
  });
  return closureView(record);
}

export async function cancelClosureRequest(userId, closureId) {
  const record = await AccountClosureRequest.findOne({
    _id: closureId,
    user: userId,
    status: { $in: ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"] },
  });
  if (!record) throw new AppError(404, "NOT_FOUND", "No open closure request was found.");
  record.status = "CANCELLED";
  record.cancelledAt = new Date();
  await record.save();
  return closureView(record);
}
