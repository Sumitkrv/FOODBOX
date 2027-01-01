import { commerceTransaction } from "../config/commerce-transaction.js";
import { isDatabaseReady } from "../config/database.js";
import {
  AccountClosureRequest, AuditEvent, BusinessSettings, BusinessSettingsHistory, CustomerRestriction, Order, Payment,
  PaymentJob, StaffProfile, Subscription, SubscriptionJob, User,
} from "../models/index.js";
import { accountStatus, roles } from "../models/user.js";
import { adminPermissions, profilePermissions } from "../utils/admin-fields.js";
import { AppError } from "../utils/app-error.js";
import { dayEnd, dayStart } from "../utils/india-time.js";
import { effectivePermissions } from "../middleware/staff-auth.js";
import { provisionStaff } from "./account-provisioning.js";
import { requireRecentReauth } from "./account-security.js";
import { escapePattern, pageMeta } from "./admin-records.js";
import { getOperationsExceptions } from "./admin-analytics.js";
import { recordAudit } from "./audit.js";
import { revokeAllSessions } from "./auth-sessions.js";

/* ---------- Helpers ---------- */

const safeCustomer = (u, stats = null, closure = null) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  phone: u.phone ?? null,
  status: u.status,
  emailVerified: Boolean(u.emailVerifiedAt),
  lastLoginAt: u.lastLoginAt ?? null,
  createdAt: u.createdAt,
  orderCount: stats?.orderCount ?? 0,
  observedSpendMinor: stats?.observedSpendMinor ?? 0,
  ...(closure && { closureRequest: { id: String(closure._id), status: closure.status, blockers: closure.blockers ?? [], createdAt: closure.createdAt } }),
});

/** Pure guard check exported for unit testing. */
export function assertDelegationAllowed(actorPermissions, targetPermissions) {
  const granted = new Set(actorPermissions);
  const disallowed = targetPermissions.filter((p) => !granted.has(p));
  if (disallowed.length) {
    throw new AppError(403, "FORBIDDEN", `You cannot grant permissions you do not hold: ${disallowed.join(", ")}.`);
  }
}

export function resolveGrantedPermissions(profile, explicitPermissions) {
  return explicitPermissions?.length
    ? [...new Set(explicitPermissions)]
    : [...(profilePermissions[profile] ?? [])];
}

/* ---------- Customer Management ---------- */

export async function listCustomers({ q, status, verified, hasClosureRequest, page = 1, limit = 25 }) {
  let closureUserIds = null;
  if (hasClosureRequest === "true") {
    closureUserIds = await AccountClosureRequest.distinct("user", { status: { $in: ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"] } });
  }
  const filter = {
    role: roles.customer,
    ...(status && { status }),
    ...(verified === "true" && { emailVerifiedAt: { $exists: true } }),
    ...(verified === "false" && { emailVerifiedAt: { $exists: false } }),
    ...(closureUserIds && { _id: { $in: closureUserIds } }),
    ...(q && {
      $or: [
        { name: { $regex: escapePattern(q), $options: "i" } },
        { email: { $regex: escapePattern(q), $options: "i" } },
        { phone: { $regex: escapePattern(q), $options: "i" } },
      ],
    }),
  };
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .select("name email phone status emailVerifiedAt lastLoginAt createdAt").lean(),
    User.countDocuments(filter),
  ]);
  const ids = users.map((u) => u._id);
  const [orderStats, closures] = await Promise.all([
    ids.length ? Order.aggregate([
      { $match: { user: { $in: ids }, confirmedAt: { $exists: true }, status: { $ne: "cancelled" } } },
      { $group: { _id: "$user", orderCount: { $sum: 1 }, observedSpendMinor: { $sum: "$pricing.totalMinor" } } },
    ]) : [],
    ids.length ? AccountClosureRequest.find({ user: { $in: ids }, status: { $in: ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"] } }).lean() : [],
  ]);
  const statMap = new Map(orderStats.map((s) => [String(s._id), s]));
  const closureMap = new Map(closures.map((c) => [String(c.user), c]));
  return {
    data: users.map((u) => safeCustomer(u, statMap.get(String(u._id)), closureMap.get(String(u._id)))),
    meta: pageMeta(page, limit, total),
  };
}

export async function getCustomerDetail(id) {
  const user = await User.findOne({ _id: id, role: roles.customer })
    .select("name email phone status emailVerifiedAt lastLoginAt createdAt").lean();
  if (!user) throw new AppError(404, "NOT_FOUND", "Customer account was not found.");
  const [orders, subscriptions, restrictions, closures] = await Promise.all([
    Order.find({ user: id }).sort({ createdAt: -1 }).limit(20).select("orderNumber status paymentMethod pricing.totalMinor confirmedAt deliveredAt createdAt").lean(),
    Subscription.find({ user: id }).sort({ createdAt: -1 }).limit(20).select("reference status billingMode frequency agreement.totalMinor startDate createdAt").lean(),
    CustomerRestriction.find({ user: id }).sort({ createdAt: -1 }).limit(30).lean(),
    AccountClosureRequest.find({ user: id }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);
  const orderIds = orders.map((o) => o._id);
  const payments = orderIds.length
    ? await Payment.find({ order: { $in: orderIds } }).select("order status method amountMinor capturedMinor refundedMinor").lean()
    : [];
  const confirmed = orders.filter((o) => o.confirmedAt && o.status !== "cancelled");
  return {
    ...safeCustomer(user, { orderCount: confirmed.length, observedSpendMinor: confirmed.reduce((a, o) => a + (o.pricing?.totalMinor ?? 0), 0) }, closures[0]),
    recentOrders: orders.map((o) => ({
      orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod ?? null,
      totalMinor: o.pricing?.totalMinor ?? 0, createdAt: o.createdAt,
    })),
    subscriptions: subscriptions.map((s) => ({
      id: String(s._id), reference: s.reference, status: s.status, billingMode: s.billingMode,
      frequency: s.frequency, amountMinor: s.agreement?.totalMinor ?? 0, startDate: s.startDate,
    })),
    paymentSummary: {
      totalCapturedMinor: payments.reduce((a, p) => a + (p.capturedMinor ?? 0), 0),
      totalRefundedMinor: payments.reduce((a, p) => a + (p.refundedMinor ?? 0), 0),
    },
    restrictions: restrictions.map((r) => ({
      id: String(r._id), action: r.action, reason: r.reason, previousStatus: r.previousStatus, newStatus: r.newStatus, createdAt: r.createdAt,
    })),
    closureRequests: closures.map((c) => ({
      id: String(c._id), status: c.status, reason: c.reason ?? null, blockers: c.blockers ?? [], createdAt: c.createdAt,
    })),
  };
}

export async function restrictCustomer(id, { reason }, { actor, requestId }) {
  return commerceTransaction(async (session) => {
    const user = await User.findOne({ _id: id, role: roles.customer }).select("+sessionVersion").session(session);
    if (!user) throw new AppError(404, "NOT_FOUND", "Customer account was not found.");
    if (user.status === accountStatus.suspended) {
      throw new AppError(409, "CONFLICT", "This customer account is already restricted.");
    }
    const previousStatus = user.status;
    user.status = accountStatus.suspended;
    user.sessionVersion = (user.sessionVersion ?? 0) + 1;
    await user.save({ session });
    await revokeAllSessions(user._id, "account_restricted", session);
    await CustomerRestriction.create([{
      user: user._id, action: "RESTRICTED", reason, previousStatus, newStatus: user.status, actor, requestId,
    }], { session });
    await recordAudit(session, { actor, requestId }, {
      resourceType: "CUSTOMER", action: "RESTRICTED", resource: user._id, label: user.name, fields: ["status"], reason, outcome: "SUCCESS",
    });
    return getCustomerDetail(id);
  });
}

export async function restoreCustomer(id, { reason }, { actor, requestId }) {
  return commerceTransaction(async (session) => {
    const user = await User.findOne({ _id: id, role: roles.customer }).session(session);
    if (!user) throw new AppError(404, "NOT_FOUND", "Customer account was not found.");
    if (user.status === accountStatus.active) {
      throw new AppError(409, "CONFLICT", "This customer account is already active.");
    }
    if (!user.emailVerifiedAt) {
      throw new AppError(409, "CONFLICT", "Only accounts with a verified email can be restored to active status.");
    }
    const previousStatus = user.status;
    user.status = accountStatus.active;
    await user.save({ session });
    await CustomerRestriction.create([{
      user: user._id, action: "RESTORED", reason, previousStatus, newStatus: user.status, actor, requestId,
    }], { session });
    await recordAudit(session, { actor, requestId }, {
      resourceType: "CUSTOMER", action: "RESTORED", resource: user._id, label: user.name, fields: ["status"], reason, outcome: "SUCCESS",
    });
    return getCustomerDetail(id);
  });
}

/* ---------- Staff Management ---------- */

async function ensureBootstrapOwner(actorId, session) {
  const anyProfile = await StaffProfile.exists({}).session(session ?? null);
  if (!anyProfile) {
    await StaffProfile.create([{
      user: actorId,
      profile: "OWNER",
      permissions: [],
      title: "Owner",
      active: true,
      assignedBy: actorId,
    }], { session: session ?? undefined });
  }
}

async function countActiveOwners(excludeUserId, session) {
  return StaffProfile.countDocuments({
    profile: "OWNER",
    active: true,
    ...(excludeUserId && { user: { $ne: excludeUserId } }),
  }).session(session ?? null);
}

const staffView = (user, profileDoc, hasAny) => {
  const effective = effectivePermissions(profileDoc, hasAny);
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    accountStatus: user.status,
    profile: effective.profile,
    title: profileDoc?.title ?? null,
    active: effective.active,
    permissions: effective.permissions,
    isBootstrapOwner: effective.isBootstrapOwner,
    version: profileDoc?.__v ?? 0,
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    ...(profileDoc?.deactivatedAt && { deactivatedAt: profileDoc.deactivatedAt }),
  };
};

export async function listStaff() {
  const [users, profiles] = await Promise.all([
    User.find({ role: roles.admin }).sort({ createdAt: 1 }).select("name email status lastLoginAt createdAt").lean(),
    StaffProfile.find().lean(),
  ]);
  const map = new Map(profiles.map((p) => [String(p.user), p]));
  const hasAny = profiles.length > 0;
  return users.map((u) => staffView(u, map.get(String(u._id)), hasAny));
}

export async function createStaffMember(input, { actor, requestId, staff }, { passwords, recordSecurity }) {
  const targetPermissions = resolveGrantedPermissions(input.profile, input.permissions);
  assertDelegationAllowed(staff.permissions, targetPermissions);
  let user;
  try {
    user = await provisionStaff(
      { name: input.name, email: input.email, password: input.password, role: roles.admin },
      { passwords, record: recordSecurity },
    );
  } catch (error) {
    if (error instanceof AppError) throw error;
    const isConflict = /existing account/i.test(error.message);
    throw new AppError(isConflict ? 409 : 422, isConflict ? "CONFLICT" : "VALIDATION_ERROR", error.message);
  }
  const profileDoc = await commerceTransaction(async (session) => {
    await ensureBootstrapOwner(actor, session);
    const [created] = await StaffProfile.create([{
      user: user._id,
      profile: input.profile,
      permissions: input.permissions?.length ? [...new Set(input.permissions)] : [],
      ...(input.title && { title: input.title }),
      active: true,
      assignedBy: actor,
    }], { session });
    await recordAudit(session, { actor, requestId }, {
      resourceType: "STAFF", action: "CREATED", resource: user._id, label: user.name,
      fields: ["profile", "permissions"], outcome: "SUCCESS",
    });
    return created;
  });
  return staffView(user, profileDoc, true);
}

export async function updateStaffPermissions(targetUserId, input, auth, { requestId, staff }) {
  if (String(targetUserId) === String(auth.user.id)) {
    throw new AppError(409, "CONFLICT", "You cannot modify your own permissions.");
  }
  const targetPermissions = resolveGrantedPermissions(input.profile, input.permissions);
  assertDelegationAllowed(staff.permissions, targetPermissions);

  const sensitiveGrant = input.profile === "OWNER" || targetPermissions.some((p) => ["staff.manage", "settings.write"].includes(p));
  if (sensitiveGrant) await requireRecentReauth(auth);

  return commerceTransaction(async (session) => {
    await ensureBootstrapOwner(auth.user.id, session);
    const targetUser = await User.findOne({ _id: targetUserId, role: roles.admin }).select("+sessionVersion").session(session);
    if (!targetUser) throw new AppError(404, "NOT_FOUND", "Staff account was not found.");
    let profileDoc = await StaffProfile.findOne({ user: targetUserId }).session(session);
    if (profileDoc && (profileDoc.__v ?? 0) !== input.version) {
      throw new AppError(409, "CONFLICT", "This staff profile was updated elsewhere. Reload and try again.");
    }
    if (profileDoc?.profile === "OWNER" && profileDoc.active && input.profile !== "OWNER") {
      if ((await countActiveOwners(targetUserId, session)) < 1) {
        throw new AppError(409, "CONFLICT", "Cannot remove or demote the last active OWNER.");
      }
    }
    if (!profileDoc) {
      [profileDoc] = await StaffProfile.create([{
        user: targetUser._id,
        profile: input.profile,
        permissions: input.permissions?.length ? [...new Set(input.permissions)] : [],
        ...(input.title && { title: input.title }),
        active: targetUser.status === accountStatus.active,
        assignedBy: auth.user.id,
      }], { session });
    } else {
      profileDoc.profile = input.profile;
      profileDoc.permissions = input.permissions?.length ? [...new Set(input.permissions)] : [];
      if (input.title !== undefined) profileDoc.title = input.title ?? undefined;
      profileDoc.assignedBy = auth.user.id;
      await profileDoc.save({ session });
    }
    // Immediately invalidate active sessions so stale permissions cannot be reused.
    targetUser.sessionVersion = (targetUser.sessionVersion ?? 0) + 1;
    await targetUser.save({ session });
    await revokeAllSessions(targetUser._id, "permissions_changed", session);
    await recordAudit(session, { actor: auth.user.id, requestId }, {
      resourceType: "STAFF", action: "PERMISSIONS_CHANGED", resource: targetUser._id, label: targetUser.name,
      fields: ["profile", "permissions"], reason: input.reason, outcome: "SUCCESS",
    });
    return staffView(targetUser, profileDoc, true);
  });
}

export async function deactivateStaffMember(targetUserId, { version, reason }, auth, { requestId }) {
  if (String(targetUserId) === String(auth.user.id)) {
    throw new AppError(409, "CONFLICT", "You cannot deactivate your own staff account.");
  }
  await requireRecentReauth(auth);
  return commerceTransaction(async (session) => {
    await ensureBootstrapOwner(auth.user.id, session);
    const targetUser = await User.findOne({ _id: targetUserId, role: roles.admin }).select("+sessionVersion").session(session);
    if (!targetUser) throw new AppError(404, "NOT_FOUND", "Staff account was not found.");
    const profileDoc = await StaffProfile.findOne({ user: targetUserId }).session(session);
    if (profileDoc && (profileDoc.__v ?? 0) !== version) {
      throw new AppError(409, "CONFLICT", "This staff profile was updated elsewhere. Reload and try again.");
    }
    if (profileDoc?.profile === "OWNER" && profileDoc.active) {
      if ((await countActiveOwners(targetUserId, session)) < 1) {
        throw new AppError(409, "CONFLICT", "Cannot deactivate the last active OWNER.");
      }
    }
    const now = new Date();
    if (profileDoc) {
      profileDoc.active = false;
      profileDoc.deactivatedAt = now;
      profileDoc.deactivatedBy = auth.user.id;
      profileDoc.deactivationReason = reason;
      await profileDoc.save({ session });
    } else {
      await StaffProfile.create([{
        user: targetUser._id, profile: "READ_ONLY_ANALYST", permissions: [], active: false,
        deactivatedAt: now, deactivatedBy: auth.user.id, deactivationReason: reason, assignedBy: auth.user.id,
      }], { session });
    }
    targetUser.status = accountStatus.suspended;
    targetUser.sessionVersion = (targetUser.sessionVersion ?? 0) + 1;
    await targetUser.save({ session });
    await revokeAllSessions(targetUser._id, "staff_deactivated", session);
    await recordAudit(session, { actor: auth.user.id, requestId }, {
      resourceType: "STAFF", action: "DEACTIVATED", resource: targetUser._id, label: targetUser.name,
      fields: ["active", "status"], reason, outcome: "SUCCESS",
    });
    return { deactivated: true, userId: String(targetUser._id) };
  });
}

/* ---------- Audit Log ---------- */

export async function listAuditEvents({ resourceType, action, actor, from, to, q, page = 1, limit = 25 }) {
  const filter = {
    ...(resourceType && { resourceType }),
    ...(action && { type: { $regex: `_${action}$` } }),
    ...(actor && { actor }),
    ...((from || to) && { createdAt: { ...(from && { $gte: dayStart(from) }), ...(to && { $lt: dayEnd(to) }) } }),
    ...(q && { $or: [{ label: { $regex: escapePattern(q), $options: "i" } }, { operationId: { $regex: escapePattern(q), $options: "i" } }] }),
  };
  const [rows, total] = await Promise.all([
    AuditEvent.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    AuditEvent.countDocuments(filter),
  ]);
  const actorIds = rows.map((r) => r.actor).filter(Boolean);
  const actorMap = actorIds.length
    ? new Map((await User.find({ _id: { $in: actorIds } }).select("name role").lean()).map((u) => [String(u._id), u]))
    : new Map();
  return {
    data: rows.map((e) => {
      const person = e.actor ? actorMap.get(String(e.actor)) : null;
      return {
        id: String(e._id),
        type: e.type,
        resourceType: e.resourceType,
        resourceId: String(e.resource),
        label: e.label ?? null,
        actor: person ? { id: String(person._id), name: person.name, role: person.role } : null,
        service: e.service ?? null,
        reason: e.reason ?? null,
        outcome: e.outcome ?? null,
        operationId: e.operationId ?? null,
        requestId: e.requestId ?? null,
        fields: e.fields ?? [],
        createdAt: e.createdAt,
      };
    }),
    meta: pageMeta(page, limit, total),
  };
}

/* ---------- Business Settings (Strict Allowlist, No Secrets) ---------- */

const runtimeCapabilities = (config) => ({
  paymentsMode: config.payments?.razorpay?.mode ?? "disabled",
  onlinePaymentsEnabled: Boolean(config.payments?.onlineEnabled && config.payments?.razorpay),
  codEnabled: Boolean(config.orders?.codEnabled),
  taxConfigured: Boolean(config.checkout?.tax),
  emailMode: config.emailMode ?? "off",
  mediaProvider: config.media?.provider ?? "off",
  subscriptionsEnabled: Boolean(config.subscriptions?.enabled),
  autoBillingEnabled: Boolean(config.subscriptions?.autoBilling),
  deliveryTrackingEnabled: Boolean(config.deliveryOps?.trackingEnabled),
  deliveryProofCodeEnabled: Boolean(config.deliveryOps?.proofCodeEnabled),
  adminReportsEnabled: Boolean(config.admin?.reportsEnabled),
  mapProvider: config.deliveryOps?.mapProvider ?? "disabled",
  routingProvider: config.deliveryOps?.routingProvider ?? "disabled",
});

const settingsView = (doc, config) => ({
  version: doc?.__v ?? 0,
  displayName: doc?.displayName ?? "FOODBOX",
  legalBusinessName: doc?.legalBusinessName ?? null,
  invoiceAddress: doc?.invoiceAddress ?? null,
  gstReference: doc?.gstReference ?? null,
  supportEmail: doc?.supportEmail ?? null,
  supportPhone: doc?.supportPhone ?? null,
  currency: "INR",
  timeZone: "Asia/Kolkata",
  defaultLowStockThreshold: doc?.defaultLowStockThreshold ?? null,
  selectionDeadlineHoursBefore: doc?.selectionDeadlineHoursBefore ?? 24,
  cancellationCutoffMinutes: doc?.cancellationCutoffMinutes ?? (config.orders?.cancelCutoffMinutes ?? 0),
  deliveryPolicyNote: doc?.deliveryPolicyNote ?? null,
  cancellationPolicyNote: doc?.cancellationPolicyNote ?? null,
  effectiveFrom: doc?.effectiveFrom ?? null,
  updatedAt: doc?.updatedAt ?? null,
  runtimeCapabilities: runtimeCapabilities(config),
});

export async function getBusinessSettings(config) {
  const doc = await BusinessSettings.findOne({ key: "default" }).lean();
  const history = await BusinessSettingsHistory.find().sort({ createdAt: -1 }).limit(10).lean();
  return {
    ...settingsView(doc, config),
    history: history.map((h) => ({
      settingsVersion: h.settingsVersion,
      changedFields: h.changedFields,
      reason: h.reason,
      effectiveFrom: h.effectiveFrom,
      createdAt: h.createdAt,
    })),
  };
}

export async function updateBusinessSettings(input, { actor, requestId }, config) {
  const { version, reason, effectiveFrom, ...fields } = input;
  return commerceTransaction(async (session) => {
    let doc = await BusinessSettings.findOne({ key: "default" }).session(session);
    if (!doc) {
      if (version !== 0) throw new AppError(409, "CONFLICT", "Settings were updated elsewhere. Reload and try again.");
      doc = new BusinessSettings({ key: "default" });
    } else if ((doc.__v ?? 0) !== version) {
      throw new AppError(409, "CONFLICT", "Settings were updated elsewhere. Reload and try again.");
    }
    const changed = [];
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      doc.set(key, value === null ? undefined : value);
      changed.push(key);
    }
    if (!changed.length) return getBusinessSettings(config);
    doc.effectiveFrom = effectiveFrom ? new Date(effectiveFrom) : new Date();
    doc.updatedBy = actor;
    await doc.save({ session });
    await BusinessSettingsHistory.create([{
      settingsVersion: doc.__v ?? 0,
      changedFields: changed,
      snapshot: {
        displayName: doc.displayName,
        legalBusinessName: doc.legalBusinessName ?? null,
        invoiceAddress: doc.invoiceAddress ?? null,
        gstReference: doc.gstReference ?? null,
        supportEmail: doc.supportEmail ?? null,
        supportPhone: doc.supportPhone ?? null,
        defaultLowStockThreshold: doc.defaultLowStockThreshold ?? null,
        selectionDeadlineHoursBefore: doc.selectionDeadlineHoursBefore,
        cancellationCutoffMinutes: doc.cancellationCutoffMinutes,
      },
      reason,
      effectiveFrom: doc.effectiveFrom,
      actor,
      requestId,
    }], { session });
    await recordAudit(session, { actor, requestId }, {
      resourceType: "SETTINGS", action: "SETTINGS_UPDATED", resource: doc._id, label: "Business settings",
      fields: changed, reason, outcome: "SUCCESS",
    });
    return getBusinessSettings(config);
  });
}

/* ---------- Operations Health ---------- */

export async function getOperationsHealth(config) {
  const [dbReady, paymentExhausted, subExhausted, exceptions] = await Promise.all([
    isDatabaseReady().catch(() => false),
    PaymentJob.countDocuments({ status: "exhausted" }),
    SubscriptionJob.countDocuments({ status: "exhausted" }),
    getOperationsExceptions({ limit: 1 }),
  ]);
  return {
    checkedAt: new Date(),
    database: dbReady ? "connected" : "unavailable",
    capabilities: runtimeCapabilities(config),
    jobs: { paymentExhausted, subscriptionExhausted: subExhausted },
    exceptions: { total: exceptions.total, byPriority: exceptions.countsByPriority },
  };
}

export const allAdminPermissions = adminPermissions;
