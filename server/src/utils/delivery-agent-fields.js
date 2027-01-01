// Shared vocabulary for delivery agents, dispatch assignments, tracking, exceptions, and cash custody.
// A unit test compares every code list with `src/lib/delivery-agent-labels.js`.

export const agentAccountStatuses = Object.freeze(["ACTIVE", "INACTIVE", "SUSPENDED"]);
export const agentAvailability = Object.freeze(["AVAILABLE", "BUSY", "OFFLINE"]);
export const vehicleTypes = Object.freeze(["BICYCLE", "SCOOTER", "MOTORCYCLE", "CAR", "VAN"]);

export const assignmentTransitions = Object.freeze({
  OFFERED: ["ACCEPTED", "DECLINED", "EXPIRED", "REVOKED"],
  ACCEPTED: ["PICKED_UP", "REVOKED"],
  DECLINED: [],
  EXPIRED: [],
  PICKED_UP: ["COMPLETED", "FAILED", "REVOKED"],
  COMPLETED: [],
  FAILED: [],
  REVOKED: [],
});
export const assignmentStatuses = Object.freeze(Object.keys(assignmentTransitions));
export const activeAssignmentStatuses = Object.freeze(["OFFERED", "ACCEPTED", "PICKED_UP"]);
export const custodyStates = Object.freeze(["at_kitchen", "with_agent", "returned", "delivered"]);

export const declineReasons = Object.freeze(["OUT_OF_AREA", "AT_CAPACITY", "SHIFT_ENDING", "VEHICLE_ISSUE", "OTHER"]);
export const failureReasons = Object.freeze([
  "CUSTOMER_UNAVAILABLE", "ADDRESS_ISSUE", "UNABLE_TO_CONTACT", "PACKAGE_DAMAGE", "COD_ISSUE", "OPERATIONAL_DELAY", "OTHER",
]);
export const handoverStatuses = Object.freeze(["PENDING_HANDOVER", "HANDOVER_RECORDED", "RECONCILED", "DISPUTED"]);
export const mapProviders = Object.freeze(["disabled", "osm-tiles"]);
export const routingProviders = Object.freeze(["disabled"]);

export const offerExpiryMinutes = 15;
export const maxDeliveryCodeAttempts = 5;
export const deliveryCodeTtlMinutes = 120;
export const maxQueuedLimit = 10;
