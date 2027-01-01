import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { expireCheckout } from "../src/services/checkout-holds.js";
import { browser, needsMongo } from "../test-support/api.js";
import { failed, ok, startShop } from "../test-support/checkout.js";
import { testAddress } from "../test-support/delivery.js";

const keyed = () => ({ "Idempotency-Key": randomUUID() });

async function orderShop(t, name) {
  const shop = await startShop(t, name), { models, admin } = shop;
  await shop.api.account("second-admin@example.test", { role: "ADMIN", name: "Second Admin" });
  const secondAdmin = await shop.api.login("second-admin@example.test");

  const held = async (person, slot) => {
    const reply = await person.prepare(slot);
    assert.ok([200, 201].includes(reply.status), JSON.stringify(reply.error));
    return reply.data;
  };
  /** Fills the cart, holds a checkout, and places a cash-on-delivery order. */
  async function place(person, { slot, coupon } = {}) {
    slot ??= await shop.slot({ inHours: 48 });
    await person.add();
    if (coupon) await person.apply(coupon);
    const checkout = await held(person, slot);
    const reply = await person.steps.order(checkout.id);
    return { ...ok(reply, 201), slot, checkout };
  }
  const view = async (number) => ok(await admin.client.request(`/admin/orders/${number}`));
  /** One action of an administrator, for the version that is on screen. */
  async function act(number, route, body = {}, { client = admin.client, version, headers = keyed() } = {}) {
    version ??= (await view(number)).version;
    return client.send("POST", `/admin/orders/${number}/${route}`, { ...body, version }, headers);
  }
  const step = async (number, status, extra) => ok(await act(number, "transition", { status, ...(status === "packed" && { packingConfirmed: true }), ...extra }));
  const stored = (number) => models.Order.findOne({ orderNumber: number }).lean();
  const reservationOf = async (number) => models.InventoryReservation.findById((await stored(number)).reservation).lean();
  const events = async (number) => (await models.OrderStatusHistory.find({ order: (await stored(number))._id }).sort({ sequence: 1 }).lean()).map(({ event }) => event);
  const onHand = async () => (await models.StockBatch.find().lean()).reduce((sum, { onHandMilli }) => sum + onHandMilli, 0);
  const neededBy = (reservation) => reservation.allocations.reduce((sum, { quantityMilli }) => sum + quantityMilli, 0);
  const consumptions = (reservation) => models.StockMovement.countDocuments({ reservation: reservation._id, type: "CONSUMPTION" });
  return { ...shop, secondAdmin, held, place, view, act, step, stored, reservationOf, events, onHand, neededBy, consumptions };
}

test("placing an order happens once or not at all", needsMongo, async (t) => {
  const shop = await orderShop(t, "placing"), { models } = shop;
  const asha = await shop.person("asha");
  await shop.coupon("WELCOME10");

  /** Everything that a placement touches, read from the database. */
  async function state(checkoutId, slot) {
    const checkout = await models.CheckoutSession.findById(checkoutId).lean();
    const [reservation, redemption, cart, orders, payments, operations] = await Promise.all([
      models.InventoryReservation.findById(checkout.inventoryReservation).lean(),
      checkout.couponRedemption && models.CouponRedemption.findById(checkout.couponRedemption).lean(),
      models.Cart.findById(checkout.cart).lean(),
      models.Order.countDocuments({ checkoutSession: checkout._id }),
      models.Payment.countDocuments(),
      models.OrderOperation.countDocuments({ kind: "PLACE" }),
    ]);
    return {
      checkout: checkout.status, reservation: reservation.state, coupon: redemption?.state,
      places: await shop.places(slot), lines: cart.items.length, orders, payments, operations,
    };
  }

  await t.test("a failure after some resources were committed rolls all of them back", async () => {
    await asha.add();
    await asha.apply("WELCOME10");
    const slot = await shop.slot({ inHours: 48 }), checkout = await shop.held(asha, slot);
    const before = await state(checkout.id, slot);
    assert.deepEqual([before.checkout, before.reservation, before.places, before.lines], ["HELD", "HELD", [1, 0], 1]);
    // Each of these is written after stock, place, and coupon were committed.
    for (const model of [models.Payment, models.OrderStatusHistory, models.OrderOperation]) {
      const broken = t.mock.method(model, "create", async () => { throw new Error("Injected failure"); });
      assert.equal((await asha.steps.order(checkout.id)).status, 500);
      broken.mock.restore();
      assert.deepEqual(await state(checkout.id, slot), before);
    }
    await shop.consistent();
    ok(await asha.steps.order(checkout.id), 201);
    assert.deepEqual(await state(checkout.id, slot), { checkout: "CONSUMED", reservation: "COMMITTED", coupon: "CONFIRMED", places: [0, 1], lines: 0, orders: 1, payments: 1, operations: 1 });
    await shop.consistent();
  });

  await t.test("identical requests at the same moment create one order", async () => {
    await asha.add();
    const slot = await shop.slot({ inHours: 48 }), checkout = await shop.held(asha, slot), key = randomUUID();
    const replies = await Promise.all([asha.steps.order(checkout.id, { key }), asha.steps.order(checkout.id, { key }), asha.steps.order(checkout.id)]);
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 200, 201], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(new Set(replies.map(({ data }) => data.orderNumber)).size, 1);
    assert.equal(await models.Order.countDocuments({ checkoutSession: checkout.id }), 1);
    assert.deepEqual(await shop.places(slot), [0, 1]);
    assert.equal(ok(await asha.steps.order(checkout.id, { key })).orderNumber, replies[0].data.orderNumber);
    await shop.consistent();
  });

  await t.test("a key that was used for one checkout cannot place another", async () => {
    const key = randomUUID();
    await asha.add();
    const first = await shop.held(asha, await shop.slot({ inHours: 48 }));
    ok(await asha.steps.order(first.id, { key }), 201);
    await asha.add();
    const slot = await shop.slot({ inHours: 48 }), second = await shop.held(asha, slot);
    failed(await asha.steps.order(second.id, { key }), 409, "IDEMPOTENCY_CONFLICT");
    failed(await asha.steps.order(second.id, { fingerprint: "f".repeat(64) }), 409, "QUOTE_CHANGED");
    assert.equal(await models.Order.countDocuments({ checkoutSession: second.id }), 0);
    assert.deepEqual(await shop.places(slot), [1, 0]);
    ok(await asha.cancel(second.id));
    failed(await asha.steps.order(second.id), 409, "CHECKOUT_ENDED");
    await shop.consistent();
  });

  await t.test("a checkout that runs out while the order is placed ends as one or the other", async () => {
    await asha.client.send("DELETE", "/cart", { version: (await asha.cart()).version });
    for (const delay of [0, 30, 80, 200]) {
      await asha.add();
      const slot = await shop.slot({ inHours: 48 }), checkout = await shop.held(asha, slot);
      const record = await models.CheckoutSession.findById(checkout.id).lean(), expiresAt = new Date(Date.now() + 60);
      await Promise.all([
        models.CheckoutSession.collection.updateOne({ _id: record._id }, { $set: { expiresAt } }),
        models.InventoryReservation.collection.updateOne({ _id: record.inventoryReservation }, { $set: { expiresAt } }),
        models.SlotReservation.collection.updateOne({ _id: record.slotReservation }, { $set: { expiresAt } }),
      ]);
      const [placed] = await Promise.all([asha.steps.order(checkout.id), wait(delay).then(() => expireCheckout(checkout.id))]);
      await wait(100);
      await expireCheckout(checkout.id);
      const after = await state(checkout.id, slot);
      if (placed.status === 201) assert.deepEqual([after.checkout, after.reservation, after.places, after.orders, after.lines], ["CONSUMED", "COMMITTED", [0, 1], 1, 0]);
      else {
        failed(placed, 409, "CHECKOUT_ENDED");
        assert.deepEqual([after.checkout, after.reservation, after.places, after.orders, after.lines], ["EXPIRED", "EXPIRED", [0, 0], 0, 1]);
        await asha.client.send("DELETE", "/cart", { version: (await asha.cart()).version });
      }
      await shop.consistent();
    }
  });

  await t.test("a reservation that expires after checkout validation ends the checkout as one unit", async () => {
    await asha.client.send("DELETE", "/cart", { version: (await asha.cart()).version });
    await asha.add();
    const slot = await shop.slot({ inHours: 48 }), checkout = await shop.held(asha, slot);
    const record = await models.CheckoutSession.findById(checkout.id).lean(), expiresAt = new Date(Date.now() + 60_000);
    await Promise.all([
      models.CheckoutSession.collection.updateOne({ _id: record._id }, { $set: { expiresAt } }),
      models.InventoryReservation.collection.updateOne({ _id: record.inventoryReservation }, { $set: { expiresAt } }),
      models.SlotReservation.collection.updateOne({ _id: record.slotReservation }, { $set: { expiresAt } }),
    ]);

    const findZone = models.DeliveryZone.findById;
    t.mock.timers.enable({ apis: ["Date"], now: new Date() });
    const advancePastExpiry = t.mock.method(models.DeliveryZone, "findById", function (...args) {
      t.mock.timers.setTime(+expiresAt + 1);
      return findZone.apply(this, args);
    });
    let placed;
    try {
      placed = await asha.steps.order(checkout.id);
    } finally {
      advancePastExpiry.mock.restore();
      t.mock.timers.reset();
    }

    failed(placed, 409, "CHECKOUT_ENDED");
    const after = await state(checkout.id, slot);
    assert.deepEqual([after.checkout, after.reservation, after.places, after.orders, after.lines], ["EXPIRED", "EXPIRED", [0, 0], 0, 1]);
    await shop.consistent();
  });

  await t.test("cash on delivery can be switched off, and a price from the browser is never read", async () => {
    await asha.add();
    const slot = await shop.slot({ inHours: 48 }), checkout = await shop.held(asha, slot);
    const body = { checkoutSessionId: checkout.id, paymentMethod: "cod", fingerprint: checkout.fingerprint };
    for (const extra of [{ totalMinor: 1 }, { items: [] }, { status: "delivered" }, { paymentStatus: "captured" }]) {
      failed(await asha.client.send("POST", "/orders", { ...body, ...extra }, keyed()), 422, "VALIDATION_ERROR");
    }
    failed(await asha.client.send("POST", "/orders", { ...body, paymentMethod: "upi" }, keyed()), 422, "VALIDATION_ERROR");
    failed(await asha.client.request("/orders", { method: "POST", body, headers: keyed() }), 403, "INVALID_CSRF");
    failed(await asha.client.send("POST", "/orders", body), 422, "INVALID_IDEMPOTENCY_KEY");

    const off = await shop.api.listen({ ...shop.api.config, orders: { codEnabled: false, cancelCutoffMinutes: 0 } });
    const same = browser(off, asha.client.cookies);
    failed(await same.send("POST", "/orders", body, keyed()), 503, "PAYMENT_METHOD_UNAVAILABLE");
    assert.equal(await models.Order.countDocuments({ checkoutSession: checkout.id }), 0);
    ok(await asha.client.send("POST", "/orders", body, keyed()), 201);
    await shop.consistent();
  });
});

test("fulfillment moves through allowed steps and uses stock once", needsMongo, async (t) => {
  const shop = await orderShop(t, "fulfillment"), { models, admin } = shop;
  const asha = await shop.person("asha");

  await t.test("the steps, what each needs, and payment that stays separate", async () => {
    const { orderNumber } = await shop.place(asha);
    let order = await shop.view(orderNumber);
    assert.deepEqual([order.status, order.payment.status, order.stockState, order.actions], ["confirmed", "pending_collection", "reserved", ["prepare", "report-exception", "cancel"]]);
    for (const status of ["packed", "out_for_delivery", "delivered", "delivery_failed", "confirmed"]) {
      failed(await shop.act(orderNumber, "transition", { status, reason: "Test", ...(status === "packed" && { packingConfirmed: true }) }), 409, "INVALID_ORDER_TRANSITION");
    }
    failed(await shop.act(orderNumber, "transition", { status: "cancelled" }), 422, "VALIDATION_ERROR");
    failed(await shop.act(orderNumber, "transition", { status: "preparing", paymentStatus: "captured" }), 422, "VALIDATION_ERROR");
    failed(await shop.act(orderNumber, "issue-inventory"), 409, "INVALID_ORDER_TRANSITION");

    await shop.step(orderNumber, "preparing");
    failed(await shop.act(orderNumber, "transition", { status: "packed", packingConfirmed: true }), 409, "INVENTORY_NOT_ISSUED");
    failed(await shop.act(orderNumber, "transition", { status: "preparing" }, { version: 0 }), 409, "ORDER_CHANGED");
    const reservation = await shop.reservationOf(orderNumber), before = await shop.onHand();
    const headers = keyed(), version = (await shop.view(orderNumber)).version;
    ok(await shop.act(orderNumber, "issue-inventory", {}, { headers, version }));
    ok(await shop.act(orderNumber, "issue-inventory", {}, { headers, version }));
    failed(await shop.act(orderNumber, "issue-inventory"), 409, "INVENTORY_ALREADY_ISSUED");
    assert.equal(await shop.onHand(), before - shop.neededBy(reservation));
    assert.equal(await shop.consumptions(reservation), reservation.allocations.length);

    failed(await shop.act(orderNumber, "transition", { status: "packed" }), 422, "VALIDATION_ERROR");
    await shop.step(orderNumber, "packed");
    await shop.step(orderNumber, "out_for_delivery");
    failed(await shop.act(orderNumber, "transition", { status: "delivery_failed" }), 422, "VALIDATION_ERROR");
    failed(await shop.act(orderNumber, "cancel", { reason: "Too late" }), 409, "CANCELLATION_UNAVAILABLE");
    await shop.step(orderNumber, "delivery_failed", { reason: "Nobody was at the door." });
    await shop.step(orderNumber, "out_for_delivery");
    order = await shop.step(orderNumber, "delivered");
    assert.deepEqual([order.status, order.payment.status, order.actions], ["delivered", "pending_collection", ["collect-cash"]]);
    for (const status of ["out_for_delivery", "cancelled", "preparing"]) {
      assert.ok([409, 422].includes((await shop.act(orderNumber, "transition", { status })).status));
    }
    const amountMinor = order.pricing.totalMinor;
    failed(await admin.client.send("POST", `/admin/orders/${orderNumber}/cod-collection`, { amountMinor: amountMinor - 1 }, keyed()), 409, "PAYMENT_AMOUNT_MISMATCH");
    const collected = ok(await admin.client.send("POST", `/admin/orders/${orderNumber}/cod-collection`, { amountMinor }, keyed()));
    assert.equal(collected.payment.status, "collected");
    failed(await admin.client.send("POST", `/admin/orders/${orderNumber}/cod-collection`, { amountMinor }, keyed()), 409, "PAYMENT_ALREADY_COMPLETED");
    assert.deepEqual(await shop.events(orderNumber), [
      "ORDER_CONFIRMED", "ORDER_PREPARING", "ORDER_INGREDIENTS_ISSUED", "ORDER_PACKED", "ORDER_DISPATCHED", "ORDER_DELIVERY_FAILED", "ORDER_DISPATCHED", "ORDER_DELIVERED",
    ]);
    const timeline = ok(await asha.client.request(`/orders/${orderNumber}/timeline`));
    assert.equal(timeline.history.at(-1).status, "delivered");
    assert.doesNotMatch(JSON.stringify(timeline), /Second Admin|Catalogue Admin|actor|operationId/);
    const [first] = await models.OrderStatusHistory.find({ order: (await shop.stored(orderNumber))._id });
    await assert.rejects(models.OrderStatusHistory.updateOne({ _id: first._id }, { $set: { to: "delivered" } }));
    await assert.rejects(models.OrderStatusHistory.deleteOne({ _id: first._id }));
    first.to = "cancelled";
    await assert.rejects(first.save());
    await shop.consistent();
  });

  await t.test("two administrators who issue at once use the stock once", async () => {
    const { orderNumber } = await shop.place(asha);
    await shop.step(orderNumber, "preparing");
    const reservation = await shop.reservationOf(orderNumber), before = await shop.onHand(), { version } = await shop.view(orderNumber);
    const replies = await Promise.all([
      shop.act(orderNumber, "issue-inventory", {}, { version }),
      shop.act(orderNumber, "issue-inventory", {}, { version, client: shop.secondAdmin }),
    ]);
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(await shop.onHand(), before - shop.neededBy(reservation));
    assert.equal(await shop.consumptions(reservation), reservation.allocations.length);
    assert.equal((await shop.events(orderNumber)).filter((event) => event === "ORDER_INGREDIENTS_ISSUED").length, 1);
    await shop.consistent();
  });

  await t.test("a cancellation and an issue at once: only one of them happens", async () => {
    for (let round = 0; round < 3; round += 1) {
      const { orderNumber } = await shop.place(asha);
      await shop.step(orderNumber, "preparing");
      const reservation = await shop.reservationOf(orderNumber), before = await shop.onHand(), { version } = await shop.view(orderNumber);
      const [issued, cancelled] = await Promise.all([
        shop.act(orderNumber, "issue-inventory", {}, { version }),
        shop.act(orderNumber, "cancel", { reason: "Test cancellation" }, { version, client: shop.secondAdmin }),
      ]);
      assert.deepEqual([issued.status, cancelled.status].sort(), [200, 409], JSON.stringify([issued.error, cancelled.error]));
      const after = await shop.view(orderNumber), state = (await shop.reservationOf(orderNumber)).state;
      if (issued.status === 200) {
        assert.deepEqual([after.status, after.stockState, state, await shop.onHand()], ["preparing", "consumed", "CONSUMED", before - shop.neededBy(reservation)]);
      } else {
        assert.deepEqual([after.status, after.stockState, state, await shop.onHand()], ["cancelled", "released", "RELEASED", before]);
      }
      await shop.consistent();
    }
  });
});

test("cancellation gives back only what may be used again", needsMongo, async (t) => {
  const shop = await orderShop(t, "cancelling"), { models } = shop;
  const asha = await shop.person("asha");
  await shop.coupon("ONCE", { perCustomerLimit: 1 });
  const reason = { reason: "Plans changed" };
  const cancel = async (number, headers = keyed(), version) => {
    version ??= ok(await asha.client.request(`/orders/${number}`)).version;
    return asha.client.send("POST", `/orders/${number}/cancel`, { ...reason, version }, headers);
  };

  await t.test("stock, place, and coupon come back once, however often it is asked", async () => {
    const before = await shop.onHand();
    const { orderNumber, slot } = await shop.place(asha, { coupon: "ONCE" });
    const reservation = await shop.reservationOf(orderNumber), headers = keyed();
    const version = ok(await asha.client.request(`/orders/${orderNumber}`)).version;
    const replies = await Promise.all([cancel(orderNumber, headers, version), cancel(orderNumber, headers, version), cancel(orderNumber, keyed(), version)]);
    assert.deepEqual(replies.map(({ status }) => status), [200, 200, 200], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(replies[0].data.status, "cancelled");
    assert.equal((await shop.reservationOf(orderNumber)).state, "RELEASED");
    assert.deepEqual([await shop.places(slot), await shop.onHand(), await shop.reserved(shop.ingredients.paneer)], [[0, 0], before, 0]);
    assert.equal(await models.StockMovement.countDocuments({ reservation: reservation._id, type: "RELEASE" }), reservation.allocations.length);
    assert.equal((await shop.events(orderNumber)).filter((event) => event === "ORDER_CANCELLED").length, 1);
    const stored = await shop.stored(orderNumber);
    assert.equal((await models.Payment.findOne({ order: stored._id })).status, "cancelled");
    assert.deepEqual([stored.cancellation.source, stored.cancellation.reason], ["customer", "Plans changed"]);
    // The coupon that may be used once is usable again.
    const second = await shop.place(asha, { coupon: "ONCE" });
    assert.equal(ok(await asha.client.request(`/orders/${second.orderNumber}`)).pricing.couponCode, "ONCE");
    await shop.consistent();
  });

  await t.test("a place in a window that takes no more bookings stays used", async () => {
    const { orderNumber, slot } = await shop.place(asha);
    await models.DeliverySlot.collection.updateOne({ _id: slot._id }, { $set: { cutoffAt: new Date(Date.now() - 1000) } });
    ok(await cancel(orderNumber));
    assert.deepEqual(await shop.places(slot), [0, 1]);
    assert.equal((await shop.reservationOf(orderNumber)).state, "RELEASED");
    await shop.consistent();
  });

  await t.test("a customer cannot cancel once the kitchen started, and issued stock never returns", async () => {
    const { orderNumber } = await shop.place(asha);
    await shop.step(orderNumber, "preparing");
    failed(await cancel(orderNumber), 409, "CANCELLATION_UNAVAILABLE");
    ok(await shop.act(orderNumber, "issue-inventory"));
    const after = await shop.onHand();
    failed(await shop.act(orderNumber, "cancel", {}), 422, "VALIDATION_ERROR");
    ok(await shop.act(orderNumber, "cancel", { reason: "The kitchen could not finish it." }));
    assert.equal(await shop.onHand(), after);
    assert.equal((await shop.reservationOf(orderNumber)).state, "CONSUMED");
    await shop.consistent();
  });
});

test("a blocked batch stops the order until someone decides", needsMongo, async (t) => {
  const shop = await orderShop(t, "exceptions"), { models, admin, ingredients } = shop;
  const asha = await shop.person("asha");
  const batchOf = async (orderNumber) => ok(await admin.client.request(`/admin/inventory/batches/${(await shop.reservationOf(orderNumber)).allocations[0].batch}`));
  const spares = () => Promise.all(Object.values(ingredients).map((record) => admin.receive(record, 5000)));

  await t.test("quarantine flags the order, and only other stock lets it continue", async () => {
    const { orderNumber } = await shop.place(asha);
    await shop.step(orderNumber, "preparing");
    await spares();
    const batch = await batchOf(orderNumber);
    ok(await admin.client.send("POST", `/admin/inventory/batches/${batch.id}/status`, { version: batch.version, status: "QUARANTINED", reason: "Test quarantine" }, keyed()));
    let order = await shop.view(orderNumber);
    assert.deepEqual([order.status, order.exception.code, order.exception.from], ["fulfillment_exception", "BATCH_BLOCKED", "preparing"]);
    assert.deepEqual(order.actions, ["resume", "reallocate", "cancel"]);
    const theirs = ok(await asha.client.request(`/orders/${orderNumber}`));
    assert.doesNotMatch(JSON.stringify(theirs), /quarantine|batch|allocation/i);
    failed(await shop.act(orderNumber, "issue-inventory"), 409, "INVALID_ORDER_TRANSITION");
    failed(await shop.act(orderNumber, "transition", { status: "packed", packingConfirmed: true }), 409, "INVALID_ORDER_TRANSITION");
    failed(await shop.act(orderNumber, "resolve-exception", { action: "resume", reason: "Try anyway" }), 409, "BATCH_BLOCKED");
    order = ok(await shop.act(orderNumber, "resolve-exception", { action: "reallocate", reason: "Other batch used" }));
    assert.equal(order.status, "preparing");
    assert.ok(order.ingredients.allocations.every((allocation) => !allocation.blockedBy));
    ok(await shop.act(orderNumber, "issue-inventory"));
    await shop.consistent();
  });

  await t.test("a batch blocked without notice is caught when stock is issued, and recorded", async () => {
    await spares();
    const { orderNumber } = await shop.place(asha);
    await shop.step(orderNumber, "preparing");
    const reservation = await shop.reservationOf(orderNumber), before = await shop.onHand();
    await models.StockBatch.collection.updateOne({ _id: reservation.allocations[0].batch }, { $set: { status: "RECALLED" } });
    failed(await shop.act(orderNumber, "issue-inventory"), 409, "BATCH_BLOCKED");
    assert.equal(await shop.onHand(), before);
    assert.equal(await shop.consumptions(reservation), 0);
    const order = await shop.view(orderNumber);
    assert.deepEqual([order.status, order.exception.code], ["fulfillment_exception", "BATCH_BLOCKED"]);
    assert.ok((await shop.events(orderNumber)).includes("ORDER_FULFILLMENT_EXCEPTION"));
    ok(await shop.act(orderNumber, "cancel", { reason: "The batch was recalled." }));
    await shop.consistent();
  });

  await t.test("staff can stop an order for another reason and resume it", async () => {
    await spares();
    const { orderNumber } = await shop.place(asha);
    failed(await shop.act(orderNumber, "transition", { status: "fulfillment_exception" }), 422, "VALIDATION_ERROR");
    await shop.step(orderNumber, "fulfillment_exception", { reason: "Kitchen power cut" });
    const theirs = ok(await asha.client.request(`/orders/${orderNumber}`));
    assert.equal(theirs.status, "fulfillment_exception");
    assert.doesNotMatch(JSON.stringify(theirs), /power cut/i);
    const order = ok(await shop.act(orderNumber, "resolve-exception", { action: "resume", reason: "Power is back" }));
    assert.equal(order.status, "confirmed");
    failed(await shop.act(orderNumber, "resolve-exception", { action: "resume", reason: "Again" }), 409, "INVALID_ORDER_TRANSITION");
    await shop.consistent();
  });
});

test("orders are private, and their prices never change", needsMongo, async (t) => {
  const shop = await orderShop(t, "privacy"), { models, admin } = shop;
  const asha = await shop.person("asha"), ben = await shop.person("ben");
  const { orderNumber } = await shop.place(asha);

  await t.test("another customer, a guest, and a customer on admin routes are refused", async () => {
    for (const path of ["", "/timeline", "/tracking", "/receipt"]) failed(await ben.client.request(`/orders/${orderNumber}${path}`), 404, "NOT_FOUND");
    failed(await ben.client.send("POST", `/orders/${orderNumber}/cancel`, { version: 0, reason: "Not mine" }, keyed()), 404, "NOT_FOUND");
    failed(await ben.client.send("POST", `/orders/${orderNumber}/reorder`, {}, keyed()), 404, "NOT_FOUND");
    assert.deepEqual(ok(await ben.client.request("/orders")), []);
    await asha.add();
    const checkout = await shop.held(asha, await shop.slot({ inHours: 48 }));
    failed(await ben.steps.order(checkout.id, { fingerprint: checkout.fingerprint }), 404, "CHECKOUT_NOT_FOUND");
    ok(await asha.cancel(checkout.id));

    const guest = browser(shop.api.base);
    failed(await guest.request(`/orders/${orderNumber}`), 401, "AUTH_REQUIRED");
    failed(await guest.request("/admin/orders"), 401, "AUTH_REQUIRED");
    failed(await ben.client.request("/admin/orders"), 403, "FORBIDDEN");
    failed(await ben.client.request(`/admin/orders/${orderNumber}`), 403, "FORBIDDEN");
    for (const route of ["transition", "issue-inventory", "cancel", "resolve-exception", "cod-collection"]) {
      failed(await ben.client.send("POST", `/admin/orders/${orderNumber}/${route}`, {}, keyed()), 403, "FORBIDDEN");
      failed(await admin.client.request(`/admin/orders/${orderNumber}/${route}`, { method: "POST", body: {}, headers: keyed() }), 403, "INVALID_CSRF");
    }
    assert.equal((await shop.stored(orderNumber)).status, "confirmed");
    failed(await asha.client.request(`/orders/FBX-${"0".repeat(32)}`), 404, "NOT_FOUND");
  });

  await t.test("the lists find orders by reference, contact, date, and status, and nothing else", async () => {
    const found = async (query) => ok(await admin.client.request(`/admin/orders?${new URLSearchParams(query)}`)).map((order) => order.orderNumber);
    const order = await shop.view(orderNumber);
    for (const q of [orderNumber, orderNumber.slice(0, 12).toLowerCase(), "asha@example.test", "9000000000", "Test Buyer", "ash"]) {
      assert.deepEqual(await found({ q }), [orderNumber], q);
    }
    for (const q of ["ben@example.test", "nobody", ".*", "FBX-FFFFFFFFFFFF"]) assert.deepEqual(await found({ q }), [], q);
    assert.deepEqual(await found({ status: "confirmed", paymentStatus: "pending_collection", deliveryDate: order.delivery.date }), [orderNumber]);
    assert.deepEqual(await found({ status: "delivered" }), []);
    assert.deepEqual(await found({ deliveryDate: "2001-01-01" }), []);
    assert.deepEqual(await found({ page: 2 }), []);
    for (const query of ["sort=total", "status[$ne]=delivered", "user=1", "limit=1000"]) failed(await admin.client.request(`/admin/orders?${query}`), 422, "VALIDATION_ERROR");
    assert.deepEqual(ok(await asha.client.request("/orders?view=active")).map((row) => [row.orderNumber, row.canCancel]), [[orderNumber, true]]);
    assert.deepEqual(ok(await asha.client.request("/orders?view=cancelled")), []);
    failed(await asha.client.request("/orders?q=ben"), 422, "VALIDATION_ERROR");
  });

  await t.test("a later price, name, or address does not change the order, and reorder says what changed", async () => {
    const before = ok(await asha.client.request(`/orders/${orderNumber}`));
    const product = await admin.get(`/products/${shop.palak.id}`);
    await admin.change("products", product, { name: "Renamed Kit", variants: product.variants.map(({ availability, ...variant }) => ({ ...variant, priceMinor: variant.priceMinor + 5000 })) });
    ok(await asha.client.send("PATCH", `/users/me/addresses/${asha.address.id}`, { ...testAddress({ line1: "Another Street" }), version: asha.address.version }));
    const after = ok(await asha.client.request(`/orders/${orderNumber}`));
    assert.deepEqual([after.items, after.pricing, after.address], [before.items, before.pricing, before.address]);
    assert.equal((await shop.view(orderNumber)).pricing.totalMinor, before.pricing.totalMinor);

    const orders = await models.Order.countDocuments();
    const reorder = ok(await asha.client.send("POST", `/orders/${orderNumber}/reorder`, {}, keyed()));
    assert.deepEqual([reorder.added, reorder.items[0].priceChanged, reorder.items[0].unitMinor - reorder.items[0].previousUnitMinor], [1, true, 5000]);
    assert.equal(await models.Order.countDocuments(), orders, "Reorder only fills the cart.");
    await shop.consistent();
  });
});
