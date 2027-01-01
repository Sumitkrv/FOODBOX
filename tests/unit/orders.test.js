import assert from "node:assert/strict";
import { test } from "node:test";
import { fulfillmentStatuses, orderTransitions, paymentStatuses, statusEvents } from "../../server/src/models/order-status.js";
import { exceptionActions, orderViews } from "../../server/src/validators/orders.js";
import * as labels from "../../src/lib/order-labels.js";

test("the words for orders cover exactly the codes of the API", () => {
  assert.deepEqual([...labels.orderStatuses].sort(), [...fulfillmentStatuses].sort());
  // `pending` is the older name of cash that is still to be collected. It is shown under the new one.
  assert.deepEqual([...labels.paymentStates].sort(), paymentStatuses.filter((status) => status !== "pending").sort());
  assert.deepEqual(labels.orderViews.map(([code]) => code), [...orderViews]);
  assert.deepEqual([...labels.terminalStatuses].sort(), fulfillmentStatuses.filter((status) => !orderTransitions[status].length).sort());
  assert.deepEqual(Object.keys(statusEvents), fulfillmentStatuses);
  for (const code of [...fulfillmentStatuses, ...paymentStatuses]) assert.notEqual(labels.orderLabel(code), "Unavailable", code);
  for (const action of exceptionActions) assert.ok(labels.actionLabels[action], action);
});

test("cash that is still to be collected never reads as paid", () => {
  for (const status of ["pending", "pending_collection"]) assert.equal(labels.paymentLabel({ method: "cod", status }), "Pending collection");
  assert.equal(labels.paymentLabel({ method: "cod", status: "captured" }), "Paid");
  assert.equal(labels.paymentLabel(undefined), "Unavailable");
  assert.equal(labels.itemSummary([{ name: "Dal Kit", quantity: 2 }, { name: "Rice Kit", quantity: 1 }]), "2 × Dal Kit, Rice Kit");
});
