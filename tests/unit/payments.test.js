import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptStatuses, paymentExceptions, paymentInstruments, paymentStatuses, refundStatuses } from "../../server/src/utils/payment-fields.js";
import { orderLabel } from "../../src/lib/order-labels.js";
import * as labels from "../../src/lib/payment-labels.js";

test("the words for payments cover exactly the codes of the API", () => {
  assert.deepEqual(Object.keys(labels.attemptLabels), [...attemptStatuses]);
  assert.deepEqual(Object.keys(labels.instrumentLabels), [...paymentInstruments]);
  assert.deepEqual(Object.keys(labels.refundLabels), [...refundStatuses]);
  assert.deepEqual(Object.keys(labels.exceptionLabels), Object.keys(paymentExceptions));
  for (const status of paymentStatuses) assert.notEqual(orderLabel(status), "Unavailable", status);
  assert.equal(labels.eventText("PAYMENT_WINDOW_CLOSED"), "Payment window closed");
});

test("a page keeps asking only while the answer can still change", () => {
  const online = { method: "online", orderStatus: "pending_payment", status: "pending_payment", refundPendingMinor: 0 };
  assert.equal(labels.paymentUnsettled(online), true);
  for (const change of [{ status: "failed" }, { orderStatus: "cancelled", status: "cancelled" }, { status: "captured", orderStatus: "confirmed" }, { method: "cod", status: "pending_collection" }]) {
    assert.equal(labels.paymentUnsettled({ ...online, ...change }), false, JSON.stringify(change));
  }
  assert.equal(labels.paymentUnsettled({ ...online, status: "refund_pending", orderStatus: "cancelled", refundPendingMinor: 100 }), true);
  assert.equal(labels.paymentUnsettled(undefined), false);
});
