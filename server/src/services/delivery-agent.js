import { createHmac, timingSafeEqual } from "node:crypto";
import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  CodCollection, DeliveryAgentProfile, DeliveryAssignment, DeliveryChallenge, LatestDeliveryLocation, Order, Payment, TrackingSession,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { activeAssignmentStatuses, maxDeliveryCodeAttempts } from "../utils/delivery-agent-fields.js";
import { uncollected } from "../utils/payment-fields.js";
import { recordAudit } from "./audit.js";
import { assertAgentEligible, assignmentView, invalidateTrackingAndChallenge, moveAssignment, recordAssignmentEvent } from "./delivery-dispatch.js";
import { moveOrder } from "./order-records.js";
import { moveStatus, recordPaymentEvent } from "./payment-records.js";

/*
 * Delivery partner self-service portal, assignment transitions, permission-based GPS ingestion,
 * atomic proof-code verification, and single-use COD collection.
 */

const hashCode = (secret, orderId, assignmentId, generation, code) =>
  createHmac("sha256", secret).update(`${orderId}|${assignmentId}|${generation}|${code}`).digest("hex");

const sameDigest = (expected, given) =>
  typeof given === "string" && /^[a-f0-9]{64}$/i.test(given)
  && timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(given, "hex"));

async function ownAssignment(userId, assignmentId, session = null) {
  const assignment = await DeliveryAssignment.findOne({ _id: assignmentId, agent: userId }).session(session);
  if (!assignment) throw new AppError(404, "NOT_FOUND", "This delivery assignment was not found.");
  return assignment;
}

function requireVersion(doc, version) {
  if ((doc.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "This assignment changed. Refresh and try again.");
}

/* ---------- Agent profile ---------- */

export async function getOwnAgentProfile(userId) {
  const [profile, activeCount, completedCount, failedCount, codAgg] = await Promise.all([
    DeliveryAgentProfile.findOne({ user: userId }).lean(),
    DeliveryAssignment.countDocuments({ agent: userId, status: { $in: activeAssignmentStatuses } }),
    DeliveryAssignment.countDocuments({ agent: userId, status: "COMPLETED" }),
    DeliveryAssignment.countDocuments({ agent: userId, status: "FAILED" }),
    CodCollection.aggregate([
      { $match: { collectedBy: profileUserId(userId) } },
      { $group: { _id: null, count: { $sum: 1 }, totalMinor: { $sum: "$amountMinor" } } },
    ]),
  ]);
  const [cod = { count: 0, totalMinor: 0 }] = codAgg;
  return {
    configured: Boolean(profile),
    ...(profile && {
      id: String(profile._id),
      agentReference: profile.agentReference,
      displayName: profile.displayName,
      contactPhone: profile.contactPhone ?? null,
      vehicleType: profile.vehicleType,
      zones: (profile.zones ?? []).map(String),
      accountStatus: profile.accountStatus,
      availability: profile.availability,
      maxQueuedAssignments: profile.maxQueuedAssignments,
      version: profile.__v ?? 0,
    }),
    metrics: {
      activeWorkload: activeCount,
      completedDeliveries: completedCount,
      failedDeliveries: failedCount,
      codCollectedCount: cod.count,
      codCollectedMinor: cod.totalMinor,
    },
  };
}

const profileUserId = (userId) => new Types.ObjectId(String(userId));

export async function updateOwnAgentProfile(userId, { version, displayName, availability, contactPhone }) {
  const profile = await DeliveryAgentProfile.findOne({ user: userId });
  if (!profile) throw new AppError(404, "NOT_FOUND", "No delivery agent profile is configured for this account.");
  requireVersion(profile, version);
  // Agents may never alter accountStatus, zones, role, or capacity limits.
  if (displayName !== undefined) profile.displayName = displayName;
  if (availability !== undefined) profile.availability = availability;
  if (contactPhone !== undefined) profile.contactPhone = contactPhone ?? undefined;
  await profile.save();
  return getOwnAgentProfile(userId);
}

/* ---------- Listing & reading own assignments ---------- */

export async function listOwnAssignments(userId, { status, page, limit }) {
  const filter = { agent: userId, ...(status && { status }) };
  const [rows, total] = await Promise.all([
    DeliveryAssignment.find(filter).sort({ assignedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    DeliveryAssignment.countDocuments(filter),
  ]);
  const orders = new Map(
    (await Order.find({ _id: { $in: rows.map(({ order }) => order) } })
      .select("status paymentMethod delivery pricing.totalMinor address")
      .lean()).map((o) => [String(o._id), o]),
  );
  return {
    data: rows.map((row) => assignmentView(row, orders.get(String(row.order)))),
    meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

export async function getOwnAssignment(userId, assignmentId, config) {
  const assignment = await ownAssignment(userId, assignmentId);
  const [order, payment, trackingSession, latestLocation] = await Promise.all([
    Order.findById(assignment.order).select("orderNumber status paymentMethod delivery pricing.totalMinor address items.name items.quantity").lean(),
    Payment.findOne({ order: assignment.order }).sort({ attemptNumber: -1 }).select("status method amountMinor capturedMinor").lean(),
    TrackingSession.findOne({ assignment: assignment._id, active: true, expiresAt: { $gt: new Date() } }).lean(),
    LatestDeliveryLocation.findOne({ assignment: assignment._id, expiresAt: { $gt: new Date() } }).lean(),
  ]);
  return {
    ...assignmentView(assignment, order),
    ...(payment && {
      payment: {
        status: payment.status,
        method: payment.method,
        amountMinor: payment.amountMinor,
        capturedMinor: payment.capturedMinor ?? 0,
      },
    }),
    tracking: {
      enabled: Boolean(config.deliveryOps?.trackingEnabled),
      active: Boolean(trackingSession),
      ...(trackingSession && { sessionId: String(trackingSession._id), startedAt: trackingSession.startedAt, lastSeq: trackingSession.lastSeq }),
      ...(latestLocation && { lastSampleAt: latestLocation.receivedAt, accuracyMeters: latestLocation.accuracyMeters }),
    },
    features: {
      proofCodeRequired: Boolean(config.deliveryOps?.proofCodeEnabled),
      agentCodEnabled: Boolean(config.deliveryOps?.agentCodEnabled),
    },
  };
}

/* ---------- Offer accept / decline / pickup ---------- */

export async function acceptAssignment(userId, assignmentId, version, context) {
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    requireVersion(assignment, version);
    if (assignment.status !== "OFFERED") throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "Only offered deliveries can be accepted.");
    if (assignment.offerExpiresAt && assignment.offerExpiresAt <= new Date()) {
      moveAssignment(assignment, "EXPIRED");
      await assignment.save({ session });
      await recordAssignmentEvent(session, assignment, { from: "OFFERED", to: "EXPIRED", source: "system", requestId: context.requestId });
      throw new AppError(409, "OFFER_EXPIRED", "This delivery offer has expired.");
    }
    await assertAgentEligible(userId, assignment.zone, session);
    moveAssignment(assignment, "ACCEPTED");
    assignment.acceptedAt = new Date();
    await assignment.save({ session });
    await recordAssignmentEvent(session, assignment, { from: "OFFERED", to: "ACCEPTED", source: "agent", actor: userId, requestId: context.requestId });
    return assignmentView(assignment);
  });
}

export async function declineAssignment(userId, assignmentId, { version, reason }, context) {
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    requireVersion(assignment, version);
    if (assignment.status !== "OFFERED") throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "Only offered deliveries can be declined.");
    moveAssignment(assignment, "DECLINED");
    assignment.declineReason = reason;
    await assignment.save({ session });
    await recordAssignmentEvent(session, assignment, { from: "OFFERED", to: "DECLINED", source: "agent", actor: userId, note: reason, requestId: context.requestId });
    return assignmentView(assignment);
  });
}

export async function pickupAssignment(userId, assignmentId, { version, note }, context) {
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    requireVersion(assignment, version);
    if (assignment.status !== "ACCEPTED") throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "Accept the assignment before confirming pickup.");
    const onRoad = await DeliveryAssignment.exists({ agent: userId, status: "PICKED_UP", _id: { $ne: assignment._id } }).session(session);
    if (onRoad) throw new AppError(409, "AGENT_AT_CAPACITY", "Finish your current active delivery before picking up another order.");
    const order = await Order.findById(assignment.order).session(session);
    if (!order || order.status !== "packed") throw new AppError(409, "INVALID_ORDER_TRANSITION", "This order is not packed and ready for pickup.");
    if (order.stockState !== "consumed") throw new AppError(409, "INVENTORY_NOT_ISSUED", "Ingredients must be issued before pickup.");
    const payment = await Payment.findOne({ order: order._id }).sort({ attemptNumber: -1 }).session(session).lean();
    if (order.paymentMethod === "online" && !payment?.capturedMinor) {
      throw new AppError(409, "PAYMENT_REQUIRED", "Online payment is not verified yet.");
    }
    const now = new Date();
    moveAssignment(assignment, "PICKED_UP");
    assignment.set({ pickedUpAt: now, custodyState: "with_agent", ...(note && { handoffNote: note }) });
    await assignment.save({ session });
    await moveOrder(order, "out_for_delivery", { actor: userId, actorRole: "DELIVERY_AGENT", source: "agent", requestId: context.requestId }, session, { reason: note });
    await recordAssignmentEvent(session, assignment, { from: "ACCEPTED", to: "PICKED_UP", source: "agent", actor: userId, note, requestId: context.requestId });
    return assignmentView(assignment, order);
  });
}

/* ---------- Permission-based GPS tracking lifecycle ---------- */

export async function startTracking(userId, assignmentId, config) {
  if (!config.deliveryOps?.trackingEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Live GPS tracking is currently disabled.");
  }
  const assignment = await ownAssignment(userId, assignmentId);
  if (assignment.status !== "PICKED_UP") {
    throw new AppError(409, "TRACKING_UNAVAILABLE", "Location sharing is available only while an order is out for delivery.");
  }
  const profile = await DeliveryAgentProfile.findOne({ user: userId }).select("accountStatus").lean();
  if (!profile || profile.accountStatus !== "ACTIVE") {
    throw new AppError(403, "FORBIDDEN", "Your agent account is not active.");
  }
  const now = new Date();
  const retentionMs = (config.deliveryOps.locationRetentionMinutes ?? 60) * 60_000;
  let sessionDoc = await TrackingSession.findOne({ assignment: assignment._id, generation: assignment.generation, active: true, expiresAt: { $gt: now } });
  if (!sessionDoc) {
    sessionDoc = await TrackingSession.create({
      assignment: assignment._id,
      order: assignment.order,
      agent: userId,
      generation: assignment.generation,
      active: true,
      startedAt: now,
      expiresAt: new Date(+now + retentionMs),
    });
  }
  return { sessionId: String(sessionDoc._id), startedAt: sessionDoc.startedAt, expiresAt: sessionDoc.expiresAt, minIntervalSeconds: config.deliveryOps.trackingMinIntervalSeconds };
}

export async function recordLocationSample(userId, assignmentId, sample, config) {
  if (!config.deliveryOps?.trackingEnabled) throw new AppError(503, "FEATURE_UNAVAILABLE", "Live GPS tracking is currently disabled.");
  const assignment = await ownAssignment(userId, assignmentId);
  if (assignment.status !== "PICKED_UP") throw new AppError(409, "TRACKING_UNAVAILABLE", "This assignment is no longer out for delivery.");
  const now = new Date();
  const sessionDoc = await TrackingSession.findOne({
    _id: sample.trackingSessionId, assignment: assignment._id, agent: userId, generation: assignment.generation, active: true, expiresAt: { $gt: now },
  });
  if (!sessionDoc) throw new AppError(409, "TRACKING_UNAVAILABLE", "No active tracking session matches this assignment.");
  if (sample.seq <= sessionDoc.lastSeq) throw new AppError(409, "STALE_LOCATION", "Ignored duplicate or out-of-order location sample.");
  const staleMs = (config.deliveryOps.trackingStaleSeconds ?? 60) * 1000;
  if (+now - +sample.deviceTimestamp > staleMs * 3) throw new AppError(409, "STALE_LOCATION", "This location sample is too old.");
  const minIntervalMs = (config.deliveryOps.trackingMinIntervalSeconds ?? 10) * 1000;
  if (sessionDoc.lastSampleAt && +now - +sessionDoc.lastSampleAt < minIntervalMs) {
    throw new AppError(429, "RATE_LIMITED", "Location updates are arriving too frequently.");
  }
  const retentionMs = (config.deliveryOps.locationRetentionMinutes ?? 60) * 60_000;
  const expiresAt = new Date(+now + retentionMs);
  const qualityWarning = sample.accuracyMeters > 250 ? "Low GPS accuracy reported by device." : undefined;

  sessionDoc.set({ lastSeq: sample.seq, lastSampleAt: now, expiresAt });
  await sessionDoc.save();
  await LatestDeliveryLocation.findOneAndUpdate(
    { assignment: assignment._id },
    {
      $set: {
        trackingSession: sessionDoc._id, order: assignment.order, agent: userId, generation: assignment.generation,
        lat: sample.lat, lng: sample.lng, accuracyMeters: sample.accuracyMeters, deviceTimestamp: sample.deviceTimestamp,
        receivedAt: now, seq: sample.seq, expiresAt, ...(qualityWarning ? { qualityWarning } : {}),
      },
      ...(!qualityWarning && { $unset: { qualityWarning: 1 } }),
    },
    { upsert: true },
  );
  return { accepted: true, seq: sample.seq, receivedAt: now, ...(qualityWarning && { qualityWarning }) };
}

export async function stopTracking(userId, assignmentId) {
  const assignment = await ownAssignment(userId, assignmentId);
  await invalidateTrackingAndChallenge(assignment, "AGENT_STOPPED", null);
  return { stopped: true };
}

/* ---------- Delivery completion, failure & COD collection ---------- */

async function verifyAndConsumeProofCode(assignment, code, config, session) {
  if (!config.deliveryOps?.proofCodeEnabled) return;
  if (!code) throw new AppError(422, "DELIVERY_CODE_REQUIRED", "Enter the customer's 6-digit delivery verification code.");
  const challenge = await DeliveryChallenge.findOne({
    order: assignment.order, assignment: assignment._id, generation: assignment.generation,
    consumedAt: { $exists: false }, invalidatedAt: { $exists: false }, expiresAt: { $gt: new Date() },
  }).select("+digest").session(session);
  if (!challenge) throw new AppError(409, "DELIVERY_CODE_INVALID", "No active delivery code exists for this assignment. Ask the customer to generate one.");
  if (challenge.attempts >= (challenge.maxAttempts ?? maxDeliveryCodeAttempts)) {
    throw new AppError(429, "DELIVERY_CODE_LOCKED", "Maximum invalid attempts reached. Ask the customer to issue a new code.");
  }
  const expected = hashCode(config.deliveryOps.proofSecret, String(assignment.order), String(assignment._id), assignment.generation, code);
  if (!sameDigest(challenge.digest, expected)) {
    // Persist failed attempt outside rollback by committing immediately on its own document.
    await DeliveryChallenge.updateOne({ _id: challenge._id }, { $inc: { attempts: 1 } });
    throw new AppError(422, "DELIVERY_CODE_INVALID", "The verification code does not match.");
  }
  challenge.consumedAt = new Date();
  await challenge.save({ session });
}

export async function completeAssignment(userId, assignmentId, { version, code, exceptionNote }, context, config) {
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    if (assignment.status === "COMPLETED") return assignmentView(assignment);
    requireVersion(assignment, version);
    if (assignment.status !== "PICKED_UP") throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "Only picked-up deliveries can be completed.");
    const order = await Order.findById(assignment.order).session(session);
    if (!order || order.status !== "out_for_delivery") throw new AppError(409, "INVALID_ORDER_TRANSITION", "Order must be out for delivery to complete.");

    if (config.deliveryOps?.proofCodeEnabled) {
      await verifyAndConsumeProofCode(assignment, code, config, session);
    }

    const now = new Date();
    moveAssignment(assignment, "COMPLETED");
    assignment.set({ completedAt: now, custodyState: "delivered", ...(exceptionNote && { handoffNote: exceptionNote }) });
    await assignment.save({ session });
    await moveOrder(order, "delivered", { actor: userId, actorRole: "DELIVERY_AGENT", source: "agent", requestId: context.requestId }, session, { reason: exceptionNote });
    await invalidateTrackingAndChallenge(assignment, "DELIVERED", session);
    await recordAssignmentEvent(session, assignment, { from: "PICKED_UP", to: "COMPLETED", source: "agent", actor: userId, note: exceptionNote, requestId: context.requestId });
    return assignmentView(assignment, order);
  });
}

export async function failAssignment(userId, assignmentId, { version, reason, note, packageReturned }, context) {
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    requireVersion(assignment, version);
    if (assignment.status !== "PICKED_UP") throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "Only picked-up deliveries can be marked failed.");
    const order = await Order.findById(assignment.order).session(session);
    if (!order || order.status !== "out_for_delivery") throw new AppError(409, "INVALID_ORDER_TRANSITION", "Order is not currently out for delivery.");
    moveAssignment(assignment, "FAILED");
    assignment.set({ failedAt: new Date(), failureReason: reason, ...(note && { failureNote: note }), custodyState: packageReturned ? "returned" : "with_agent" });
    await assignment.save({ session });
    await moveOrder(order, "delivery_failed", { actor: userId, actorRole: "DELIVERY_AGENT", source: "agent", requestId: context.requestId }, session, { reason: note ?? reason });
    await invalidateTrackingAndChallenge(assignment, "FAILED", session);
    await recordAssignmentEvent(session, assignment, { from: "PICKED_UP", to: "FAILED", source: "agent", actor: userId, note: `${reason}${note ? `: ${note}` : ""}`, requestId: context.requestId });
    return assignmentView(assignment, order);
  });
}

export async function agentCollectCod(userId, assignmentId, { amountMinor, reference, note }, context, config) {
  if (!config.deliveryOps?.agentCodEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Delivery agent COD collection is currently disabled.");
  }
  return commerceTransaction(async (session) => {
    const assignment = await ownAssignment(userId, assignmentId, session);
    if (!["PICKED_UP", "COMPLETED"].includes(assignment.status)) {
      throw new AppError(409, "CASH_COLLECTION_UNAVAILABLE", "COD can only be recorded for picked-up or completed assignments.");
    }
    const order = await Order.findById(assignment.order).session(session);
    const payment = await Payment.findOne({ order: order._id, method: "cod" }).session(session);
    if (!order || !payment) throw new AppError(409, "CASH_COLLECTION_UNAVAILABLE", "This order is not a cash-on-delivery order.");
    if (!uncollected.includes(payment.status)) {
      if (payment.capturedMinor) throw new AppError(409, "PAYMENT_ALREADY_COMPLETED", "COD for this order is already recorded.");
      throw new AppError(409, "CASH_COLLECTION_UNAVAILABLE", "No cash is outstanding for this order.");
    }
    if (amountMinor !== payment.amountMinor) {
      throw new AppError(409, "PAYMENT_AMOUNT_MISMATCH", `Collect the exact outstanding total of ₹${(payment.amountMinor / 100).toFixed(2)}.`);
    }
    const now = new Date(), from = payment.status;
    await CodCollection.create([{
      order: order._id, payment: payment._id, amountMinor, collectedBy: userId, collectedAt: now, reference, note, requestId: context.requestId,
    }], { session });
    payment.set({ capturedMinor: amountMinor, capturedAt: now, collectedBy: userId });
    moveStatus(payment, "collected");
    await payment.save({ session });
    await recordPaymentEvent(session, payment, { type: "CASH_COLLECTED", from, amountMinor, source: "agent", actor: userId, note, requestId: context.requestId });
    await recordAudit(session, context, { resourceType: "PAYMENT", action: "COLLECTED_BY_AGENT", resource: payment._id, label: order.orderNumber });
    return { orderNumber: order.orderNumber, amountMinor, collectedAt: now };
  });
}
