import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentAccountStatuses as apiAccountStatuses, agentAvailability as apiAvailability, assignmentStatuses as apiAssignmentStatuses,
  declineReasons as apiDeclineReasons, failureReasons as apiFailureReasons, handoverStatuses as apiHandoverStatuses,
  vehicleTypes as apiVehicleTypes,
} from "../../server/src/utils/delivery-agent-fields.js";
import {
  agentAccountStatuses, agentAvailability, assignmentStatuses, assignmentTone, declineReasons, failureReasons, handoverStatuses, vehicleTypes,
} from "../../src/lib/delivery-agent-labels.js";

const codes = (pairs) => pairs.map(([code]) => code).sort();

test("delivery agent labels match the API vocabulary exactly", () => {
  assert.deepEqual(codes(agentAccountStatuses), [...apiAccountStatuses].sort());
  assert.deepEqual(codes(agentAvailability), [...apiAvailability].sort());
  assert.deepEqual(codes(vehicleTypes), [...apiVehicleTypes].sort());
  assert.deepEqual(codes(assignmentStatuses), [...apiAssignmentStatuses].sort());
  assert.deepEqual(codes(declineReasons), [...apiDeclineReasons].sort());
  assert.deepEqual(codes(failureReasons), [...apiFailureReasons].sort());
  assert.deepEqual(codes(handoverStatuses), [...apiHandoverStatuses].sort());
  assert.match(assignmentTone("COMPLETED"), /emerald/);
  assert.match(assignmentTone("FAILED"), /red/);
  assert.match(assignmentTone("PICKED_UP"), /amber/);
});
