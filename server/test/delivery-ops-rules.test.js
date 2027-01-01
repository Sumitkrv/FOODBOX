import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { parseEnv } from "../src/config/env.js";
import {
  CashHandover, DeliveryAgentProfile, DeliveryAssignment, DeliveryChallenge, DeliveryStatusEvent, LatestDeliveryLocation, TrackingSession,
} from "../src/models/index.js";
import { activeAssignmentStatuses, assignmentTransitions } from "../src/utils/delivery-agent-fields.js";
import {
  adminAgentCreate, agentSelfUpdate, codCollectBody, completeBody, failBody, handoverCreate, locationSample, pickupBody, reassignBody,
} from "../src/validators/delivery-ops.js";

const oid = (n = 1) => n.toString(16).padStart(24, "0");

test("Phase 13 environment flags default safely off and require a strong proof secret when enabled", () => {
  const defaults = parseEnv({});
  assert.deepEqual(defaults.deliveryOps, {
    trackingEnabled: false,
    trackingMinIntervalSeconds: 10,
    trackingStaleSeconds: 60,
    locationRetentionMinutes: 60,
    agentCodEnabled: false,
    proofCodeEnabled: false,
    proofSecret: undefined,
    mapProvider: "disabled",
    routingProvider: "disabled",
  });
  assert.throws(() => parseEnv({ DELIVERY_PROOF_CODE_ENABLED: "true" }), /DELIVERY_PROOF_SECRET/);
  assert.throws(() => parseEnv({ DELIVERY_PROOF_CODE_ENABLED: "true", DELIVERY_PROOF_SECRET: "short" }), /DELIVERY_PROOF_SECRET/);
  const enabled = parseEnv({
    DELIVERY_TRACKING_ENABLED: "true",
    DELIVERY_AGENT_COD_ENABLED: "true",
    DELIVERY_PROOF_CODE_ENABLED: "true",
    DELIVERY_PROOF_SECRET: "s".repeat(40),
  });
  assert.equal(enabled.deliveryOps.trackingEnabled, true);
  assert.equal(enabled.deliveryOps.proofCodeEnabled, true);
});

test("assignment state machine forbids skipping pickup or mutating terminal states", () => {
  assert.equal(assignmentTransitions.OFFERED.includes("COMPLETED"), false);
  assert.equal(assignmentTransitions.DECLINED.includes("PICKED_UP"), false);
  assert.equal(assignmentTransitions.PICKED_UP.includes("COMPLETED"), true);
  assert.equal(assignmentTransitions.PICKED_UP.includes("FAILED"), true);
  assert.deepEqual(assignmentTransitions.COMPLETED, []);
  assert.deepEqual(assignmentTransitions.FAILED, []);
  assert.deepEqual(assignmentTransitions.REVOKED, []);
  assert.deepEqual(assignmentTransitions.EXPIRED, []);
  assert.deepEqual(activeAssignmentStatuses, ["OFFERED", "ACCEPTED", "PICKED_UP"]);
});

test("Phase 13 validators enforce strict schemas, finite coordinates, and checklist/custody guards", () => {
  // Agent cannot self-assign zones or account status.
  assert.equal(agentSelfUpdate.safeParse({ version: 0, availability: "AVAILABLE" }).success, true);
  assert.equal(agentSelfUpdate.safeParse({ version: 0, accountStatus: "ACTIVE" }).success, false);
  assert.equal(agentSelfUpdate.safeParse({ version: 0, zones: [oid(1)] }).success, false);

  assert.equal(adminAgentCreate.safeParse({ userId: oid(1), displayName: "Ravi", vehicleType: "SCOOTER" }).success, true);
  assert.equal(pickupBody.safeParse({ version: 0, checklistConfirmed: false }).success, false);
  assert.equal(pickupBody.safeParse({ version: 0, checklistConfirmed: true }).success, true);
  assert.equal(reassignBody.safeParse({ agentId: oid(2), reason: "Flat tyre" }).success, true);

  // Location bounds and monotonicity inputs.
  assert.equal(locationSample.safeParse({
    trackingSessionId: oid(3), lat: 19.076, lng: 72.8777, accuracyMeters: 15,
    deviceTimestamp: "2026-12-31T08:00:00Z", seq: 1,
  }).success, true);
  assert.equal(locationSample.safeParse({
    trackingSessionId: oid(3), lat: 95, lng: 72.8777, accuracyMeters: 15,
    deviceTimestamp: "2026-12-31T08:00:00Z", seq: 1,
  }).success, false);

  assert.equal(completeBody.safeParse({ version: 0, code: "123456" }).success, true);
  assert.equal(completeBody.safeParse({ version: 0, code: "12ab" }).success, false);
  assert.equal(failBody.safeParse({ version: 0, reason: "CUSTOMER_UNAVAILABLE" }).success, true);
  assert.equal(codCollectBody.safeParse({ amountMinor: 50000 }).success, true);
  assert.equal(codCollectBody.safeParse({ amountMinor: 0 }).success, false);
  assert.equal(handoverCreate.safeParse({ agentId: oid(1), collectionIds: [oid(2)], handedOverMinor: 50000 }).success, true);
});

test("Phase 13 models enforce partial unique active assignment, TTL indexes, and hidden proof digest", async () => {
  const uniqueActive = DeliveryAssignment.schema.indexes().find(([keys, opts]) => keys.order === 1 && opts.unique);
  assert.ok(uniqueActive, "Order must have at most one active assignment.");
  assert.deepEqual(uniqueActive[1].partialFilterExpression.status.$in, activeAssignmentStatuses);
  assert.equal(DeliveryChallenge.schema.path("digest").options.select, false);
  assert.equal(TrackingSession.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds, 0);
  assert.equal(LatestDeliveryLocation.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds, 0);
  assert.equal(DeliveryChallenge.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds, 0);

  const profile = new DeliveryAgentProfile({ user: new Types.ObjectId(), displayName: "Test Agent" });
  await profile.validate();
  assert.equal(profile.accountStatus, "ACTIVE");
  assert.equal(profile.availability, "OFFLINE");

  const handover = new CashHandover({
    agent: new Types.ObjectId(), collections: [new Types.ObjectId()], expectedMinor: 50000,
    handedOverMinor: 49000, discrepancyMinor: -1000, recordedBy: new Types.ObjectId(), recordedAt: new Date(),
  });
  await handover.validate();

  const ev = new DeliveryStatusEvent({ assignment: new Types.ObjectId(), order: new Types.ObjectId(), generation: 1, to: "OFFERED", source: "admin" });
  await ev.validate();
});
