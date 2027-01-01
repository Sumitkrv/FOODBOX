import { createHmac, randomInt } from "node:crypto";
import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  CashHandover, CodCollection, DeliveryAgentProfile, DeliveryAssignment, DeliveryChallenge, LatestDeliveryLocation, Order, TrackingSession,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { activeAssignmentStatuses, deliveryCodeTtlMinutes, maxDeliveryCodeAttempts } from "../utils/delivery-agent-fields.js";
import { recordAudit } from "./audit.js";
import { orderHistory } from "./order-lifecycle.js";

/*
 * Customer-facing authenticated order tracking, cryptographic delivery verification code issuance,
 * and the separate cash custody handover & reconciliation ledger.
 */

const hashCode = (secret, orderId, assignmentId, generation, code) =>
  createHmac("sha256", secret).update(`${orderId}|${assignmentId}|${generation}|${code}`).digest("hex");

/** Authenticated owner-scoped tracking snapshot. Never exposes live location after delivery ends. */
export async function getOrderTracking(userId, orderNumber, config) {
  const order = await Order.findOne({ orderNumber, user: userId }).lean();
  if (!order) throw new AppError(404, "NOT_FOUND", "This order was not found.");
  const [timeline, assignment] = await Promise.all([
    orderHistory(order),
    DeliveryAssignment.findOne({ order: order._id }).sort({ generation: -1 }).lean(),
  ]);
  const isOutForDelivery = order.status === "out_for_delivery" && assignment?.status === "PICKED_UP";
  const [agentProfile, activeSession, latestLocation, activeChallenge] = await Promise.all([
    assignment ? DeliveryAgentProfile.findOne({ user: assignment.agent }).select("displayName vehicleType").lean() : null,
    isOutForDelivery ? TrackingSession.findOne({ assignment: assignment._id, generation: assignment.generation, active: true, expiresAt: { $gt: new Date() } }).lean() : null,
    isOutForDelivery ? LatestDeliveryLocation.findOne({ assignment: assignment._id, generation: assignment.generation, expiresAt: { $gt: new Date() } }).lean() : null,
    isOutForDelivery && config.deliveryOps?.proofCodeEnabled
      ? DeliveryChallenge.findOne({ order: order._id, assignment: assignment._id, generation: assignment.generation, consumedAt: { $exists: false }, invalidatedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).select("expiresAt attempts maxAttempts").lean()
      : null,
  ]);
  const staleMs = (config.deliveryOps?.trackingStaleSeconds ?? 60) * 1000;
  const freshLocation = activeSession && latestLocation && (Date.now() - +latestLocation.receivedAt <= staleMs * 2);

  return {
    orderNumber: order.orderNumber,
    status: order.status,
    delivery: order.delivery && {
      date: order.delivery.date,
      label: order.delivery.label,
      startsAt: order.delivery.startsAt,
      endsAt: order.delivery.endsAt,
    },
    timeline: timeline.map(({ to, at, source, reason }) => ({ status: to, at, source, ...(reason && { reason }) })),
    ...(assignment && {
      assignment: {
        status: assignment.status,
        ...(agentProfile && { partnerName: agentProfile.displayName, vehicleType: agentProfile.vehicleType }),
        ...(assignment.pickedUpAt && { pickedUpAt: assignment.pickedUpAt }),
        ...(assignment.completedAt && { completedAt: assignment.completedAt }),
      },
    }),
    tracking: {
      enabled: Boolean(config.deliveryOps?.trackingEnabled),
      available: Boolean(isOutForDelivery && activeSession),
      mapProvider: config.deliveryOps?.mapProvider ?? "disabled",
      routingProvider: config.deliveryOps?.routingProvider ?? "disabled",
      etaAvailable: false,
      ...(isOutForDelivery && freshLocation && {
        location: {
          lat: latestLocation.lat,
          lng: latestLocation.lng,
          accuracyMeters: latestLocation.accuracyMeters,
          receivedAt: latestLocation.receivedAt,
          ...(latestLocation.qualityWarning && { qualityWarning: latestLocation.qualityWarning }),
        },
      }),
    },
    proofCode: {
      enabled: Boolean(config.deliveryOps?.proofCodeEnabled),
      active: Boolean(activeChallenge),
      ...(activeChallenge && { expiresAt: activeChallenge.expiresAt }),
    },
  };
}

/**
 * Generates and stores only an HMAC digest of a fresh 6-digit delivery code.
 * Plaintext is returned once exclusively to the authenticated customer owning the order.
 */
export async function issueDeliveryCode(userId, orderNumber, config) {
  if (!config.deliveryOps?.proofCodeEnabled || !config.deliveryOps?.proofSecret) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Delivery verification codes are currently disabled.");
  }
  const order = await Order.findOne({ orderNumber, user: userId }).select("_id orderNumber status").lean();
  if (!order) throw new AppError(404, "NOT_FOUND", "This order was not found.");
  const assignment = await DeliveryAssignment.findOne({ order: order._id, status: { $in: activeAssignmentStatuses } }).lean();
  if (!assignment || assignment.status !== "PICKED_UP") {
    throw new AppError(409, "CONFLICT", "A delivery verification code can be generated once the order is out for delivery.");
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const now = new Date();
  const expiresAt = new Date(+now + deliveryCodeTtlMinutes * 60_000);
  const digest = hashCode(config.deliveryOps.proofSecret, String(order._id), String(assignment._id), assignment.generation, code);
  await DeliveryChallenge.findOneAndUpdate(
    { order: order._id, assignment: assignment._id, generation: assignment.generation },
    { $set: { digest, attempts: 0, maxAttempts: maxDeliveryCodeAttempts, expiresAt }, $unset: { consumedAt: 1, invalidatedAt: 1 } },
    { upsert: true },
  );
  return { orderNumber: order.orderNumber, code, expiresAt };
}

/* ---------- Cash custody handover ledger ---------- */

const handoverView = (doc) => ({
  id: String(doc._id),
  handoverRef: doc.handoverRef,
  agentId: String(doc.agent),
  collectionCount: doc.collections.length,
  expectedMinor: doc.expectedMinor,
  handedOverMinor: doc.handedOverMinor,
  discrepancyMinor: doc.discrepancyMinor,
  status: doc.status,
  recordedAt: doc.recordedAt,
  ...(doc.reconciledAt && { reconciledAt: doc.reconciledAt }),
  ...(doc.note && { note: doc.note }),
  version: doc.__v ?? 0,
});

export async function getAgentCashLedger(userId) {
  const [collections, handovers] = await Promise.all([
    CodCollection.find({ collectedBy: userId }).sort({ collectedAt: -1 }).limit(100).lean(),
    CashHandover.find({ agent: userId }).sort({ recordedAt: -1 }).limit(50).lean(),
  ]);
  const orders = new Map(
    (await Order.find({ _id: { $in: collections.map(({ order }) => order) } }).select("orderNumber").lean()).map((o) => [String(o._id), o.orderNumber]),
  );
  const handoverStatusByCollection = new Map();
  for (const handover of handovers) {
    for (const cid of handover.collections) handoverStatusByCollection.set(String(cid), handover.status);
  }
  const totalCollectedMinor = collections.reduce((sum, c) => sum + c.amountMinor, 0);
  const reconciledMinor = handovers.filter((h) => h.status === "RECONCILED").reduce((sum, h) => sum + h.handedOverMinor, 0);
  const pendingCustodyMinor = collections
    .filter((c) => handoverStatusByCollection.get(String(c._id)) !== "RECONCILED")
    .reduce((sum, c) => sum + c.amountMinor, 0);

  return {
    summary: { totalCollectedMinor, reconciledMinor, pendingCustodyMinor },
    collections: collections.map((c) => ({
      id: String(c._id),
      orderNumber: orders.get(String(c.order)),
      amountMinor: c.amountMinor,
      collectedAt: c.collectedAt,
      custodyStatus: handoverStatusByCollection.get(String(c._id)) ?? "PENDING_HANDOVER",
      ...(c.reference && { reference: c.reference }),
    })),
    handovers: handovers.map(handoverView),
  };
}

export async function listCashHandovers({ status, agentId, page, limit }) {
  const filter = { ...(status && { status }), ...(agentId && { agent: agentId }) };
  const [rows, total] = await Promise.all([
    CashHandover.find(filter).sort({ recordedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    CashHandover.countDocuments(filter),
  ]);
  return { data: rows.map(handoverView), meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

export async function recordCashHandover({ agentId, collectionIds, handedOverMinor, note }, context) {
  return commerceTransaction(async (session) => {
    const uniqueIds = [...new Set(collectionIds)];
    const collections = await CodCollection.find({ _id: { $in: uniqueIds }, collectedBy: agentId }).session(session).lean();
    if (collections.length !== uniqueIds.length) {
      throw new AppError(422, "VALIDATION_ERROR", "One or more cash collections were not found for this agent.");
    }
    const alreadyHanded = await CashHandover.exists({ collections: { $in: uniqueIds }, status: { $ne: "DISPUTED" } }).session(session);
    if (alreadyHanded) {
      throw new AppError(409, "CONFLICT", "One or more selected collections already belong to a handover record.");
    }
    const expectedMinor = collections.reduce((sum, c) => sum + c.amountMinor, 0);
    const [doc] = await CashHandover.create([{
      agent: agentId,
      collections: uniqueIds,
      expectedMinor,
      handedOverMinor,
      discrepancyMinor: handedOverMinor - expectedMinor,
      status: "HANDOVER_RECORDED",
      recordedBy: context.actor,
      recordedAt: new Date(),
      note,
    }], { session });
    await recordAudit(session, context, { resourceType: "CASH_HANDOVER", action: "RECORDED", resource: doc._id, label: doc.handoverRef });
    return handoverView(doc);
  });
}

export async function reconcileCashHandover(handoverId, { version, status, note }, context) {
  const doc = await CashHandover.findById(handoverId);
  if (!doc) throw new AppError(404, "NOT_FOUND", "Cash handover record not found.");
  if ((doc.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "This handover record changed. Refresh and try again.");
  if (doc.status === "RECONCILED") throw new AppError(409, "CONFLICT", "This handover has already been reconciled.");
  doc.set({ status, reconciledBy: context.actor, reconciledAt: new Date(), ...(note && { note }) });
  await doc.save();
  await recordAudit(null, context, { resourceType: "CASH_HANDOVER", action: status, resource: doc._id, label: doc.handoverRef });
  return handoverView(doc);
}
