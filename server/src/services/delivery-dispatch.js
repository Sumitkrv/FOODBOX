import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  CashHandover, CodCollection, DeliveryAgentProfile, DeliveryAssignment, DeliveryChallenge, DeliveryStatusEvent, DeliveryZone,
  LatestDeliveryLocation, Order, Payment, TrackingSession, User,
} from "../models/index.js";
import { roles } from "../models/user.js";
import { AppError } from "../utils/app-error.js";
import { activeAssignmentStatuses, assignmentTransitions, offerExpiryMinutes } from "../utils/delivery-agent-fields.js";
import { recordAudit } from "./audit.js";
import { moveOrder } from "./order-records.js";

/*
 * Dispatch engine and administrator management of delivery agents, assignments, reassignment,
 * exceptions, and real delivery metrics derived strictly from persisted records.
 */

export const recordAssignmentEvent = (session, assignment, { from, to, source, actor, note, requestId }) =>
  DeliveryStatusEvent.create([{
    assignment: assignment._id, order: assignment.order, generation: assignment.generation,
    from, to, source, actor, note, requestId,
  }], { session });

export function moveAssignment(assignment, to) {
  if (assignment.status === to) return false;
  if (!assignmentTransitions[assignment.status]?.includes(to)) {
    throw new AppError(409, "INVALID_ASSIGNMENT_TRANSITION", "This assignment cannot move to that state.");
  }
  assignment.status = to;
  return true;
}

/** Immediately invalidates tracking sessions, latest location, and delivery verification challenges. */
export async function invalidateTrackingAndChallenge(assignment, reason, session) {
  const now = new Date();
  await Promise.all([
    TrackingSession.updateMany(
      { assignment: assignment._id, active: true },
      { $set: { active: false, stoppedAt: now, stopReason: reason } },
      { session },
    ),
    LatestDeliveryLocation.deleteMany({ assignment: assignment._id }, { session }),
    DeliveryChallenge.updateMany(
      { assignment: assignment._id, consumedAt: { $exists: false }, invalidatedAt: { $exists: false } },
      { $set: { invalidatedAt: now } },
      { session },
    ),
  ]);
}

const agentView = (profile, workload = 0) => ({
  id: String(profile._id),
  userId: String(profile.user),
  agentReference: profile.agentReference,
  displayName: profile.displayName,
  ...(profile.contactPhone && { contactPhone: profile.contactPhone }),
  vehicleType: profile.vehicleType,
  zones: (profile.zones ?? []).map(String),
  accountStatus: profile.accountStatus,
  availability: profile.availability,
  maxQueuedAssignments: profile.maxQueuedAssignments,
  activeWorkload: workload,
  version: profile.__v ?? 0,
  createdAt: profile.createdAt,
  updatedAt: profile.updatedAt,
});

export const assignmentView = (assignment, order, agentName) => ({
  id: String(assignment._id),
  assignmentRef: assignment.assignmentRef,
  orderId: String(assignment.order),
  orderNumber: assignment.orderNumber,
  agentId: String(assignment.agent),
  ...(agentName && { agentName }),
  generation: assignment.generation,
  status: assignment.status,
  custodyState: assignment.custodyState,
  assignedAt: assignment.assignedAt,
  ...(assignment.offerExpiresAt && { offerExpiresAt: assignment.offerExpiresAt }),
  ...(assignment.acceptedAt && { acceptedAt: assignment.acceptedAt }),
  ...(assignment.pickedUpAt && { pickedUpAt: assignment.pickedUpAt }),
  ...(assignment.completedAt && { completedAt: assignment.completedAt }),
  ...(assignment.failedAt && { failedAt: assignment.failedAt }),
  ...(assignment.declineReason && { declineReason: assignment.declineReason }),
  ...(assignment.failureReason && { failureReason: assignment.failureReason }),
  ...(assignment.failureNote && { failureNote: assignment.failureNote }),
  ...(assignment.handoffNote && { handoffNote: assignment.handoffNote }),
  ...(assignment.revokedReason && { revokedReason: assignment.revokedReason }),
  version: assignment.__v ?? 0,
  ...(order && {
    orderStatus: order.status,
    paymentMethod: order.paymentMethod,
    deliveryDate: order.delivery?.date,
    deliveryLabel: order.delivery?.label,
    zoneName: order.delivery?.zoneName,
    totalMinor: order.pricing?.totalMinor,
    address: order.address && {
      recipientName: order.address.recipientName,
      line1: order.address.line1,
      city: order.address.city,
      postalCode: order.address.postalCode,
      ...(order.address.deliveryInstructions && { deliveryInstructions: order.address.deliveryInstructions }),
    },
  }),
});

/* ---------- Admin: Delivery Agent Management ---------- */

export async function listDeliveryAgents() {
  const [profiles, workloads] = await Promise.all([
    DeliveryAgentProfile.find().sort({ createdAt: -1 }).limit(100).lean(),
    DeliveryAssignment.aggregate([
      { $match: { status: { $in: activeAssignmentStatuses } } },
      { $group: { _id: "$agent", count: { $sum: 1 } } },
    ]),
  ]);
  const counts = new Map(workloads.map(({ _id, count }) => [String(_id), count]));
  return profiles.map((p) => agentView(p, counts.get(String(p.user)) ?? 0));
}

export async function createDeliveryAgent(input, context) {
  const user = await User.findOne({ _id: input.userId, role: roles.deliveryAgent }).select("_id").lean();
  if (!user) throw new AppError(404, "NOT_FOUND", "No DELIVERY_AGENT user account was found for that ID.");
  if (input.zones?.length) {
    const validZones = await DeliveryZone.countDocuments({ _id: { $in: input.zones } });
    if (validZones !== new Set(input.zones).size) {
      throw new AppError(422, "VALIDATION_ERROR", "One or more delivery zones do not exist.");
    }
  }
  const existing = await DeliveryAgentProfile.exists({ user: input.userId });
  if (existing) throw new AppError(409, "CONFLICT", "A delivery agent profile already exists for this user.");
  const profile = await DeliveryAgentProfile.create({
    user: input.userId,
    displayName: input.displayName,
    contactPhone: input.contactPhone,
    vehicleType: input.vehicleType,
    zones: input.zones,
    accountStatus: input.accountStatus,
    maxQueuedAssignments: input.maxQueuedAssignments,
  });
  await recordAudit(null, context, { resourceType: "DELIVERY_AGENT", action: "CREATED", resource: profile._id, label: profile.agentReference });
  return agentView(profile, 0);
}

export async function updateDeliveryAgent(id, { version, ...changes }, context) {
  const profile = await DeliveryAgentProfile.findById(id);
  if (!profile) throw new AppError(404, "NOT_FOUND", "Delivery agent profile not found.");
  if ((profile.__v ?? 0) !== version) throw new AppError(409, "CONFLICT", "This agent profile changed. Refresh and try again.");
  if (changes.zones?.length) {
    const validZones = await DeliveryZone.countDocuments({ _id: { $in: changes.zones } });
    if (validZones !== new Set(changes.zones).size) throw new AppError(422, "VALIDATION_ERROR", "One or more delivery zones do not exist.");
  }
  if (changes.displayName !== undefined) profile.displayName = changes.displayName;
  if (changes.contactPhone !== undefined) profile.contactPhone = changes.contactPhone ?? undefined;
  if (changes.vehicleType !== undefined) profile.vehicleType = changes.vehicleType;
  if (changes.zones !== undefined) profile.zones = changes.zones;
  if (changes.accountStatus !== undefined) profile.accountStatus = changes.accountStatus;
  if (changes.availability !== undefined) profile.availability = changes.availability;
  if (changes.maxQueuedAssignments !== undefined) profile.maxQueuedAssignments = changes.maxQueuedAssignments;
  await profile.save();
  // Suspending an agent immediately terminates any live tracking sessions.
  if (profile.accountStatus === "SUSPENDED") {
    const active = await DeliveryAssignment.find({ agent: profile.user, status: "PICKED_UP" });
    for (const assignment of active) {
      await invalidateTrackingAndChallenge(assignment, "AGENT_SUSPENDED", null);
    }
  }
  await recordAudit(null, context, { resourceType: "DELIVERY_AGENT", action: "UPDATED", resource: profile._id, label: profile.agentReference });
  const workload = await DeliveryAssignment.countDocuments({ agent: profile.user, status: { $in: activeAssignmentStatuses } });
  return agentView(profile, workload);
}

/* ---------- Assignment prerequisites & engine ---------- */

export async function assertAgentEligible(agentUserId, zoneId, session) {
  const user = await User.findOne({ _id: agentUserId, role: roles.deliveryAgent, status: "ACTIVE" }).select("_id").session(session).lean();
  if (!user) throw new AppError(409, "AGENT_UNAVAILABLE", "This delivery agent account is not active.");
  const profile = await DeliveryAgentProfile.findOne({ user: agentUserId }).session(session);
  if (!profile || profile.accountStatus !== "ACTIVE") {
    throw new AppError(409, "AGENT_UNAVAILABLE", "This delivery agent is not operationally active.");
  }
  if (zoneId && profile.zones.length && !profile.zones.some((z) => String(z) === String(zoneId))) {
    throw new AppError(409, "AGENT_ZONE_MISMATCH", "This delivery agent is not assigned to this order's delivery zone.");
  }
  const activeCount = await DeliveryAssignment.countDocuments({ agent: agentUserId, status: { $in: activeAssignmentStatuses } }).session(session);
  if (activeCount >= profile.maxQueuedAssignments) {
    throw new AppError(409, "AGENT_AT_CAPACITY", `This agent already has ${activeCount} active assignments (limit: ${profile.maxQueuedAssignments}).`);
  }
  return profile;
}

export async function assignDelivery(orderNumber, agentUserId, context) {
  return commerceTransaction(async (session) => {
    const order = await Order.findOne({ orderNumber }).session(session);
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found.");
    if (order.status !== "packed") {
      throw new AppError(409, "INVALID_ORDER_TRANSITION", "Only packed orders ready for dispatch can be assigned.");
    }
    if (order.stockState !== "consumed") {
      throw new AppError(409, "INVENTORY_NOT_ISSUED", "Ingredients must be physically issued before assigning delivery.");
    }
    const payment = await Payment.findOne({ order: order._id }).sort({ attemptNumber: -1 }).session(session).lean();
    if (order.paymentMethod === "online" && !payment?.capturedMinor) {
      throw new AppError(409, "PAYMENT_REQUIRED", "Online orders require verified captured payment before dispatch.");
    }
    const existing = await DeliveryAssignment.exists({ order: order._id, status: { $in: activeAssignmentStatuses } }).session(session);
    if (existing) throw new AppError(409, "CONFLICT", "This order already has an active delivery assignment.");

    const profile = await assertAgentEligible(agentUserId, order.delivery?.zone, session);
    const previousMax = await DeliveryAssignment.findOne({ order: order._id }).sort({ generation: -1 }).select("generation").session(session).lean();
    const now = new Date();
    const [assignment] = await DeliveryAssignment.create([{
      order: order._id,
      orderNumber: order.orderNumber,
      agent: agentUserId,
      zone: order.delivery?.zone,
      generation: (previousMax?.generation ?? 0) + 1,
      status: "OFFERED",
      custodyState: "at_kitchen",
      assignedBy: context.actor,
      assignedAt: now,
      offerExpiresAt: new Date(+now + offerExpiryMinutes * 60_000),
    }], { session });
    await recordAssignmentEvent(session, assignment, { to: "OFFERED", source: "admin", actor: context.actor, requestId: context.requestId });
    await recordAudit(session, context, { resourceType: "DELIVERY_ASSIGNMENT", action: "ASSIGNED", resource: assignment._id, label: order.orderNumber });
    return assignmentView(assignment, order, profile.displayName);
  });
}

export async function reassignDelivery(orderNumber, { agentId, reason, confirmCustodyTransfer }, context) {
  return commerceTransaction(async (session) => {
    const order = await Order.findOne({ orderNumber }).session(session);
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found.");
    const current = await DeliveryAssignment.findOne({ order: order._id, status: { $in: activeAssignmentStatuses } }).session(session);
    if (!current) throw new AppError(409, "CONFLICT", "No active assignment exists to reassign.");
    if (current.custodyState === "with_agent" && !confirmCustodyTransfer) {
      throw new AppError(409, "CUSTODY_TRANSFER_REQUIRED", "This order has already been picked up. Confirm actual package custody transfer before reassigning.");
    }
    const profile = await assertAgentEligible(agentId, order.delivery?.zone, session);
    const fromStatus = current.status;
    moveAssignment(current, "REVOKED");
    current.set({ revokedAt: new Date(), revokedReason: reason });
    await current.save({ session });
    await invalidateTrackingAndChallenge(current, "REASSIGNED", session);
    await recordAssignmentEvent(session, current, { from: fromStatus, to: "REVOKED", source: "admin", actor: context.actor, note: reason, requestId: context.requestId });

    const now = new Date();
    const [next] = await DeliveryAssignment.create([{
      order: order._id,
      orderNumber: order.orderNumber,
      agent: agentId,
      zone: order.delivery?.zone,
      generation: current.generation + 1,
      status: "OFFERED",
      custodyState: current.custodyState === "with_agent" ? "with_agent" : "at_kitchen",
      assignedBy: context.actor,
      assignedAt: now,
      offerExpiresAt: new Date(+now + offerExpiryMinutes * 60_000),
    }], { session });
    await recordAssignmentEvent(session, next, { to: "OFFERED", source: "admin", actor: context.actor, note: `Reassigned from ${current.assignmentRef}`, requestId: context.requestId });
    await recordAudit(session, context, { resourceType: "DELIVERY_ASSIGNMENT", action: "REASSIGNED", resource: next._id, label: order.orderNumber });
    return assignmentView(next, order, profile.displayName);
  });
}

export async function resolveDeliveryException(orderNumber, { action, note }, context) {
  return commerceTransaction(async (session) => {
    const order = await Order.findOne({ orderNumber }).session(session);
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found.");
    if (order.status !== "delivery_failed") {
      throw new AppError(409, "INVALID_ORDER_TRANSITION", "Only failed deliveries can be resolved here.");
    }
    if (action === "cancel") {
      await moveOrder(order, "cancelled", { ...context, source: "admin" }, session, { reason: note });
    } else if (action === "return_package") {
      await DeliveryAssignment.updateMany(
        { order: order._id, custodyState: "with_agent" },
        { $set: { custodyState: "returned" } },
        { session },
      );
    }
    await recordAudit(session, context, { resourceType: "ORDER", action: `DELIVERY_EXCEPTION_${action.toUpperCase()}`, resource: order._id, label: order.orderNumber });
    return { orderNumber: order.orderNumber, status: order.status, action, note };
  });
}

/* ---------- Dispatch board & real operational metrics ---------- */

export async function getDispatchBoard({ date, zoneId, status }) {
  const orderFilter = {
    status: status ?? { $in: ["packed", "out_for_delivery", "delivery_failed"] },
    ...(date && { "delivery.date": date }),
    ...(zoneId && { "delivery.zone": zoneId }),
  };
  const [orders, assignments, agents, codUnreconciled, handoversOpen] = await Promise.all([
    Order.find(orderFilter).sort({ "delivery.startsAt": 1, createdAt: 1 }).limit(100).lean(),
    DeliveryAssignment.find({ status: { $in: activeAssignmentStatuses } }).lean(),
    listDeliveryAgents(),
    CodCollection.countDocuments(),
    CashHandover.countDocuments({ status: { $in: ["PENDING_HANDOVER", "HANDOVER_RECORDED", "DISPUTED"] } }),
  ]);
  const assignmentByOrder = new Map(assignments.map((a) => [String(a.order), a]));
  const agentByUser = new Map(agents.map((a) => [a.userId, a]));

  const [completedCount, failedCount, awaitingDispatchCount] = await Promise.all([
    DeliveryAssignment.countDocuments({ status: "COMPLETED" }),
    DeliveryAssignment.countDocuments({ status: "FAILED" }),
    Order.countDocuments({ status: "packed" }),
  ]);

  const rows = orders.map((order) => {
    const active = assignmentByOrder.get(String(order._id));
    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      stockState: order.stockState,
      paymentMethod: order.paymentMethod,
      totalMinor: order.pricing?.totalMinor ?? 0,
      deliveryDate: order.delivery?.date,
      deliveryLabel: order.delivery?.label,
      zoneId: order.delivery?.zone ? String(order.delivery.zone) : undefined,
      zoneName: order.delivery?.zoneName,
      assignment: active ? assignmentView(active, null, agentByUser.get(String(active.agent))?.displayName) : null,
    };
  });

  const finished = completedCount + failedCount;
  return {
    orders: rows,
    agents,
    metrics: {
      awaitingDispatch: awaitingDispatchCount,
      activeAgents: agents.filter((a) => a.accountStatus === "ACTIVE").length,
      availableAgents: agents.filter((a) => a.accountStatus === "ACTIVE" && a.availability === "AVAILABLE").length,
      completedDeliveries: completedCount,
      failedDeliveries: failedCount,
      completionRate: finished > 0 ? Math.round((completedCount / finished) * 1000) / 10 : null,
      codCollectionsTotal: codUnreconciled,
      openCashHandovers: handoversOpen,
    },
  };
}
