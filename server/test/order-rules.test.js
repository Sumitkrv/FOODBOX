import assert from "node:assert/strict";
import { test } from "node:test";
import { fulfillmentStatuses, nextFulfillment, openStatuses, orderTransitions } from "../src/models/order-status.js";
import { canCancel, cancelDeadline } from "../src/services/order-lifecycle.js";
import { adminOrdersQuery, placeOrder, transitionOrder } from "../src/validators/orders.js";

const now = new Date("2030-01-10T06:00:00Z"), hour = 3_600_000;
const config = { orders: { codEnabled: true, cancelCutoffMinutes: 60 } };
const order = (status, fields) => ({ status, delivery: { startsAt: new Date(+now + 5 * hour) }, ...fields });
const unpaid = [{ status: "pending_collection" }];
const ask = (record, source, payments = unpaid, at = now) => canCancel(record, payments, source, config, at);

test("only listed changes of status are possible", () => {
  assert.deepEqual(Object.keys(orderTransitions).sort(), [...fulfillmentStatuses].sort());
  for (const [from, targets] of Object.entries(orderTransitions)) {
    assert.ok(!targets.includes(from) && !targets.includes("pending_payment"), from);
    assert.ok(targets.every((target) => fulfillmentStatuses.includes(target)), from);
  }
  assert.deepEqual(Object.entries(orderTransitions).filter(([, targets]) => !targets.length).map(([status]) => status).sort(), ["cancelled", "delivered"]);
  for (const [from, to] of Object.entries(nextFulfillment)) assert.ok(orderTransitions[from].includes(to), from);
  // No step is skipped, and nothing is delivered that was not sent out.
  assert.ok(!orderTransitions.confirmed.includes("packed") && !orderTransitions.packed.includes("delivered"));
  assert.ok(!orderTransitions.out_for_delivery.includes("cancelled"));
  assert.deepEqual([...openStatuses, "delivered", "cancelled"].sort(), [...fulfillmentStatuses].sort());
});

test("a customer cancels before the kitchen starts and before the cutoff", () => {
  assert.equal(+cancelDeadline(order("confirmed"), config), +now + 4 * hour);
  assert.equal(ask(order("confirmed"), "customer"), true);
  assert.equal(ask(order("confirmed"), "customer", unpaid, new Date(+now + 4 * hour)), false);
  for (const status of ["preparing", "packed", "out_for_delivery", "delivered", "cancelled", "delivery_failed"]) {
    assert.equal(ask(order(status), "customer"), false, status);
  }
  assert.equal(ask(order("fulfillment_exception", { stockState: "reserved" }), "customer"), true);
  assert.equal(ask(order("fulfillment_exception", { stockState: "consumed" }), "customer"), false);
});

test("nothing that was paid online is cancelled here, and only an unpaid order expires", () => {
  for (const status of ["authorized", "captured", "partially_refunded"]) assert.equal(ask(order("confirmed"), "admin", [{ status }]), false, status);
  for (const status of ["confirmed", "preparing", "packed", "delivery_failed", "fulfillment_exception"]) assert.equal(ask(order(status), "admin"), true, status);
  for (const status of ["out_for_delivery", "delivered", "cancelled"]) assert.equal(ask(order(status), "admin"), false, status);
  const due = order("pending_payment", { paymentDueAt: new Date(+now - 1) });
  assert.equal(ask(due, "system"), true);
  assert.equal(ask(order("pending_payment", { paymentDueAt: new Date(+now + hour) }), "system"), false);
  assert.equal(ask(order("confirmed", { paymentDueAt: due.paymentDueAt }), "system"), false);
});

test("order requests accept only their own fields", () => {
  const body = { checkoutSessionId: "a".repeat(24), paymentMethod: "cod", fingerprint: "b".repeat(64) };
  assert.equal(placeOrder.safeParse(body).success, true);
  for (const extra of [{ totalMinor: 1 }, { status: "delivered" }, { user: "a".repeat(24) }]) assert.equal(placeOrder.safeParse({ ...body, ...extra }).success, false);
  assert.equal(placeOrder.safeParse({ ...body, paymentMethod: "card" }).success, false);
  assert.equal(transitionOrder.safeParse({ version: 1, status: "preparing" }).success, true);
  for (const bad of [{ status: "packed" }, { status: "cancelled" }, { status: "delivery_failed" }, { status: "preparing", paymentStatus: "captured" }, { status: { $ne: "x" } }]) {
    assert.equal(transitionOrder.safeParse({ version: 1, ...bad }).success, false, JSON.stringify(bad));
  }
  assert.equal(transitionOrder.safeParse({ status: "preparing" }).success, false, "The version that the person saw is required.");
  assert.equal(adminOrdersQuery.safeParse({ sort: "total" }).success, false);
});
