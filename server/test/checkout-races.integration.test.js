import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { cancelCheckout } from "../src/services/checkout.js";
import { expireCheckout } from "../src/services/checkout-holds.js";
import { reserveInventory } from "../src/services/reservations.js";
import { needsMongo } from "../test-support/api.js";
import { failed, ok, startShop } from "../test-support/checkout.js";

test("checkouts that arrive at the same time", needsMongo, async (t) => {
  const shop = await startShop(t, "races"), { admin, models, palak, ingredients, places, person, runOut, reserved } = shop;
  const outcomes = (replies) => replies.map(({ status }) => status).sort();
  const audits = (type, resource) => models.AuditEvent.countDocuments({ type, ...(resource && { resource }) });
  const ready = async (name, slot, product) => {
    const buyer = await person(name);
    await buyer.add(product);
    const { version } = await buyer.cart(), quote = ok(await buyer.quote(slot));
    return { buyer, go: (key) => buyer.steps.prepare(buyer.address, slot, version, quote.fingerprint, key) };
  };

  await t.test("1. the last place in a slot goes to one customer", async () => {
    const slot = await shop.slot({ capacity: 1 }), before = await audits("CHECKOUT_CREATED");
    const buyers = [await ready("place-a", slot), await ready("place-b", slot), await ready("place-c", slot)];
    const replies = await Promise.all(buyers.map(({ go }) => go()));
    assert.deepEqual(outcomes(replies), [201, 409, 409], JSON.stringify(replies.map(({ error }) => error)));
    assert.ok(replies.filter(({ status }) => status === 409).every(({ error }) => error.code === "SLOT_UNAVAILABLE"));
    assert.deepEqual([await places(slot), await models.SlotReservation.countDocuments({ slot: slot._id }), await reserved(ingredients.paneer)], [[1, 0], 1, 200]);
    assert.equal(await audits("CHECKOUT_CREATED"), before + 1);
    await shop.consistent();
    const won = replies.findIndex(({ status }) => status === 201);
    ok(await buyers[won].buyer.cancel(replies[won].data.id));
    // The place is free again, and one of the others gets it.
    assert.deepEqual(outcomes(await Promise.all(buyers.filter((_, index) => index !== won).map(({ go }) => go()))), [201, 409]);
    assert.deepEqual(await places(slot), [1, 0]);
  });

  await t.test("2. the last use of a coupon goes to one customer", async () => {
    const coupon = await shop.coupon("LASTONE", { totalLimit: 1 }), slot = await shop.slot({ capacity: 9 });
    const buyers = await Promise.all(["coupon-a", "coupon-b"].map(async (name) => {
      const buyer = await person(name);
      await buyer.add();
      await buyer.apply("LASTONE");
      return { buyer, version: (await buyer.cart()).version, quote: ok(await buyer.quote(slot)) };
    }));
    const paneer = await reserved(ingredients.paneer);
    const replies = await Promise.all(buyers.map(({ buyer, version, quote }) => buyer.steps.prepare(buyer.address, slot, version, quote.fingerprint)));
    assert.deepEqual(outcomes(replies), [201, 422], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(replies.find(({ status }) => status === 422).error.code, "INVALID_COUPON");
    assert.deepEqual([(await admin.get(`/coupons/${coupon.id}`)).usage, await models.CouponRedemption.countDocuments({ coupon: coupon.id }), await places(slot), await reserved(ingredients.paneer) - paneer], [{ used: 0, held: 1, discountMinor: 0 }, 1, [1, 0], 200]);
    await shop.consistent();
  });

  await t.test("3. checkouts that share an ingredient never take more than there is", async () => {
    // Two different kits use cashew or paneer. 75 g of cashew is enough for one butter masala, not for two.
    const slot = await shop.slot({ capacity: 9 }), masala = shop.products["paneer-butter-masala"], small = { ...masala, variants: masala.variants.filter(({ servings }) => servings === 2) };
    const buyers = [await ready("stock-a", slot, small), await ready("stock-b", slot, small), await ready("stock-c", slot, palak)];
    const replies = await Promise.all(buyers.map(({ go }) => go()));
    assert.deepEqual(outcomes(replies), [201, 201, 409], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(replies.find(({ status }) => status === 409).error.code, "STOCK_UNAVAILABLE");
    assert.equal(replies[2].status, 201, "The kit without cashew is not affected.");
    assert.deepEqual([await reserved(ingredients.cashew), await places(slot)], [50, [2, 0]]);
    await shop.consistent();
  });

  await t.test("4. when the slot fails after the ingredients were reserved, nothing is saved", async () => {
    const slot = await shop.slot({ capacity: 3 }), { buyer, go } = await ready("rollback", slot);
    const watched = async () => Object.fromEntries(await Promise.all(["CheckoutSession", "SlotReservation", "InventoryReservation", "StockMovement", "CouponRedemption", "AuditEvent"].map(async (name) => [name, await models[name].countDocuments()])));
    const before = [await watched(), await reserved(ingredients.paneer), await places(slot)];
    // The slot record is written only after the ingredients. Making that write fail shows what the transaction undoes.
    const { create } = models.SlotReservation;
    let stockWasReserved = false;
    models.SlotReservation.create = async (rows, options) => {
      stockWasReserved = await models.InventoryReservation.exists({ owner: buyer.user.id }).session(options.session) !== null;
      throw Object.assign(new Error("Slot storage failed"), { name: "TestFailure" });
    };
    try {
      assert.equal((await go()).status, 500);
    } finally {
      models.SlotReservation.create = create;
    }
    assert.equal(stockWasReserved, true, "The ingredients were reserved inside the transaction before the failure.");
    assert.deepEqual([await watched(), await reserved(ingredients.paneer), await places(slot)], before);
    assert.equal((await buyer.cart()).items.length, 1);
    ok(await go(), 201);
    await shop.consistent();
  });

  await t.test("5. one customer who sends the same request many times gets one checkout", async () => {
    const slot = await shop.slot({ capacity: 9 }), { buyer, go } = await ready("double", slot), key = randomUUID();
    const paneer = await reserved(ingredients.paneer), replies = await Promise.all([go(key), go(key), go(key), go(key)]);
    assert.deepEqual([outcomes(replies), new Set(replies.map(({ data }) => data.id)).size], [[200, 200, 200, 201], 1], JSON.stringify(replies.map(({ error }) => error)));
    // Two tabs send different keys. The second finds the checkout of the first.
    const tabs = await Promise.all([go(), go()]);
    assert.deepEqual([outcomes(tabs), tabs[0].data.id], [[200, 200], replies[0].data.id]);
    assert.deepEqual([await places(slot), await reserved(ingredients.paneer) - paneer, await models.CheckoutSession.countDocuments({ user: buyer.user.id })], [[1, 0], 200, 1]);
    // Confirming it twice at once still makes one order.
    const orders = await Promise.all([buyer.steps.order(replies[0].data.id), buyer.steps.order(replies[0].data.id)]);
    assert.deepEqual([outcomes(orders), orders[0].data.orderNumber], [[200, 201], orders[1].data.orderNumber]);
    assert.deepEqual([await places(slot), await models.Order.countDocuments({ user: buyer.user.id })], [[0, 1], 1]);
    failed(await buyer.cancel(replies[0].data.id), 409, "CHECKOUT_ENDED");
    await shop.consistent();
  });

  await t.test("6. a cancellation and the expiry together release everything once", async () => {
    await shop.coupon("ONCE", { totalLimit: 50 });
    const slot = await shop.slot({ capacity: 9 }), buyer = await person("both");
    await buyer.add();
    await buyer.apply("ONCE");
    for (let round = 0; round < 4; round += 1) {
      const paneer = await reserved(ingredients.paneer), session = ok(await buyer.prepare(slot), 201);
      const { inventoryReservation, slotReservation, couponRedemption } = await models.CheckoutSession.findById(session.id).lean();
      await runOut(session.id);
      const results = await Promise.allSettled([cancelCheckout(buyer.user.id, session.id), expireCheckout(session.id), expireCheckout(session.id), buyer.request(`/checkout/sessions/${session.id}`)]);
      assert.deepEqual(results.filter(({ status }) => status === "rejected"), []);
      assert.deepEqual([await places(slot), await reserved(ingredients.paneer)], [[0, 0], paneer]);
      const released = await models.StockMovement.aggregate([{ $match: { reservation: inventoryReservation } }, { $group: { _id: null, reserved: { $sum: "$reservedDeltaMilli" }, count: { $sum: 1 } } }]);
      assert.deepEqual([released[0].reserved, released[0].count], [0, 8], "Four ingredients: each reserved once and released once.");
      assert.deepEqual([(await models.SlotReservation.findById(slotReservation)).state, (await models.CouponRedemption.findById(couponRedemption)).state], ["EXPIRED", "RELEASED"]);
      assert.equal(await audits("CHECKOUT_EXPIRED", session.id) + await audits("CHECKOUT_CANCELLED", session.id), 1);
    }
    await shop.consistent();
  });

  await t.test("a checkout and stock work by the shop do not deadlock", async () => {
    const slot = await shop.slot({ capacity: 9 }), { go } = await ready("mixed", slot);
    const [checkout] = await Promise.all([go(), admin.receive(ingredients.paneer, 100), reserveInventory({
      operationId: `test:${randomUUID()}`, service: "test", owner: admin.user.id, neededUntil: slot.endsAt, ttlSeconds: 60,
      selections: [{ mealKit: palak.id, sku: (await models.MealKit.findById(palak.id)).configurations[0].sku, quantity: 1, addOns: [] }],
    }, { actor: admin.user.id })]);
    ok(checkout, 201);
    await shop.consistent();
  });
});
