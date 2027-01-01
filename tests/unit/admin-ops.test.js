import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adminPermissions, datePresets, exceptionPriorities, exceptionTypes, groupIntervals, reportFormats, reportStatuses,
  reportTypes, staffProfiles,
} from "../../server/src/utils/admin-fields.js";
import {
  datePresetLabels, exceptionPriorityLabels, exceptionTypeLabels, formatDelta, groupIntervalLabels, permissionLabels,
  reportFormatLabels, reportStatusLabels, reportTypeLabels, staffProfileLabels,
} from "../../src/lib/admin-labels.js";

test("Phase 14 admin labels match the API vocabulary exactly", () => {
  assert.deepEqual(Object.keys(staffProfileLabels).sort(), [...staffProfiles].sort());
  assert.deepEqual(Object.keys(permissionLabels).sort(), [...adminPermissions].sort());
  assert.deepEqual(Object.keys(reportTypeLabels).sort(), [...reportTypes].sort());
  assert.deepEqual(Object.keys(reportFormatLabels).sort(), [...reportFormats].sort());
  assert.deepEqual(Object.keys(reportStatusLabels).sort(), [...reportStatuses].sort());
  assert.deepEqual(Object.keys(exceptionTypeLabels).sort(), [...exceptionTypes].sort());
  assert.deepEqual(Object.keys(exceptionPriorityLabels).sort(), [...exceptionPriorities].sort());
  assert.deepEqual(Object.keys(datePresetLabels).sort(), [...datePresets].sort());
  assert.deepEqual(Object.keys(groupIntervalLabels).sort(), [...groupIntervals].sort());
});

test("delta formatter handles null denominators honestly", () => {
  assert.equal(formatDelta(null), "N/A vs prior period");
  assert.equal(formatDelta(undefined), "N/A vs prior period");
  assert.equal(formatDelta(12.5), "+12.5% vs prior period");
  assert.equal(formatDelta(-4.2), "-4.2% vs prior period");
});
