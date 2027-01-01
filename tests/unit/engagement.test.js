import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deliveryAttemptStatuses, helpCategories, helpStatuses, notificationCategories, notificationChannels,
  reviewReportReasons, reviewReportStatuses, reviewSortOptions, reviewStatuses, supportCategories, supportPriorities,
  supportStatuses,
} from "../../server/src/utils/engagement-fields.js";
import {
  deliveryAttemptStatusLabels, helpCategoryLabels, helpStatusLabels, notificationCategoryLabels,
  notificationChannelLabels, reviewReportReasonLabels, reviewReportStatusLabels, reviewSortLabels,
  reviewStatusLabels, supportCategoryLabels, supportPriorityLabels, supportStatusLabels,
} from "../../src/lib/engagement-labels.js";

test("Phase 15 engagement labels match the API vocabulary exactly", () => {
  assert.deepEqual(Object.keys(reviewStatusLabels).sort(), [...reviewStatuses].sort());
  assert.deepEqual(Object.keys(reviewReportReasonLabels).sort(), [...reviewReportReasons].sort());
  assert.deepEqual(Object.keys(reviewReportStatusLabels).sort(), [...reviewReportStatuses].sort());
  assert.deepEqual(Object.keys(reviewSortLabels).sort(), [...reviewSortOptions].sort());
  assert.deepEqual(Object.keys(notificationCategoryLabels).sort(), [...notificationCategories].sort());
  assert.deepEqual(Object.keys(notificationChannelLabels).sort(), [...notificationChannels].sort());
  assert.deepEqual(Object.keys(deliveryAttemptStatusLabels).sort(), [...deliveryAttemptStatuses].sort());
  assert.deepEqual(Object.keys(supportCategoryLabels).sort(), [...supportCategories].sort());
  assert.deepEqual(Object.keys(supportPriorityLabels).sort(), [...supportPriorities].sort());
  assert.deepEqual(Object.keys(supportStatusLabels).sort(), [...supportStatuses].sort());
  assert.deepEqual(Object.keys(helpCategoryLabels).sort(), [...helpCategories].sort());
  assert.deepEqual(Object.keys(helpStatusLabels).sort(), [...helpStatuses].sort());
});
