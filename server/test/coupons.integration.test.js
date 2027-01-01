import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { commerceTransaction } from "../src/config/commerce-transaction.js";
import { confirmRedemption, holdRedemption, releaseRedemption } from "../src/services/coupons.js";
import { browser, needsMongo, startApi } from "../test-support/api.js";
import { checkoutSteps, testAddress, testSlot, testZone } from "../test-support/delivery.js";
import { catalogueApi, sampleCatalogue } from "../test-support/catalogue.js";

const day = 86_400_000;

test("coupons from the admin form to a redeemed order", needsMongo, async (t) => {
  const api = await startApi(t, "coupons");
  const { models } = api;
  const admin = await catalogueApi(api);
  const { products, categories } = await sampleCatalogue(admin);
  const palak = products["palak-paneer"], rice = products["lemon-rice"], [small] = palak.variants;
  const guest = browser(api.base);
  const ok = (reply, status = 200) => {
    assert.equal(reply.status, status, JSON.stringify(reply.error));
    return reply.data;
  };
  const failed = (reply, status, code) => assert.deepEqual([reply.status, reply.error?.code], [status, code]);
  const add = async (client, product, variant = product.variants[0], fields = {}) => ok(await client.send("POST", "/cart/items", { productId: product.id, variantId: variant.id, ...fields }, { "Idempotency-Key": randomUUID() }));
  const cart = async (client) => ok(await client.request("/cart"));
  const apply = async (client, code) => client.send("POST", "/cart/coupon", { code, version: (await cart(client)).version });
  const rule = (code, fields = {}) => ({ code, discountType: "percentage", discountBasisPoints: 1000, startsAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + day), state: "active", ...fields });
  const create = (code, fields) => admin.create("coupons", rule(code, fields));
  const read = (coupon) => admin.get(`/coupons/${coupon.id}`);
  async function person(name) {
    await api.account(`${name}@example.test`, { name });
    return api.login(`${name}@example.test`);
  }
  const preview = (items, couponCode, client = guest) => client.post("/cart/preview", { items, ...(couponCode && { couponCode }) });
  const palakLine = { ref: "a", productId: palak.id, variantId: small.id, addOns: [{ addOnId: "extra-roti", quantity: 1 }], quantity: 1 };

  await t.test("only administrators manage coupons, and every change is recorded", async () => {
    const buyer = await person("curious");
    await api.account("rider@example.test", { role: "DELIVERY_AGENT" });
    const rider = await api.login("rider@example.test"), id = "a".repeat(24);
    for (const [method, path, body] of [["GET", ""], ["GET", `/${id}`], ["POST", "", rule("HACK")], ["POST", "/preview", {}], ["PATCH", `/${id}`, { version: 0 }], ["DELETE", `/${id}`, { version: 0 }]]) {
      for (const client of [buyer, rider]) failed(await client.send(method, `/admin/coupons${path}`, method === "GET" ? undefined : body), 403, "FORBIDDEN");
      assert.equal((await guest.send(method, `/admin/coupons${path}`, method === "GET" ? undefined : body)).status, 401);
    }
    let coupon = await admin.create("coupons", rule("audit-me", { state: undefined, description: "Autumn test", categoryIds: [categories.paneer.id], productIds: [rice.id] }));
    assert.deepEqual([coupon.code, coupon.state, coupon.phase, coupon.createdBy], ["AUDIT-ME", "inactive", "inactive", "Catalogue Admin"]);
    assert.deepEqual([coupon.products, coupon.categories], [[{ id: rice.id, name: "Lemon Rice" }], [{ id: categories.paneer.id, name: "Paneer Kits" }]]);
    coupon = await admin.change("coupons", coupon, { discountBasisPoints: 1500, state: "active" });
    failed(await admin.send("PATCH", `/coupons/${coupon.id}`, { version: 0, discountBasisPoints: 100 }), 409, "CATALOGUE_CHANGED");
    failed(await admin.send("PATCH", `/coupons/${coupon.id}`, { version: coupon.version, code: "NEW" }), 422, "VALIDATION_ERROR");
    coupon = await admin.change("coupons", coupon, { state: "inactive" });
    coupon = await admin.archive("coupons", coupon);
    assert.equal(coupon.phase, "archived");
    assert.ok(await models.Coupon.exists({ _id: coupon.id }), "Archiving deletes nothing.");
    const events = await models.AuditEvent.find({ resource: coupon.id }).sort({ _id: 1 }).lean();
    assert.deepEqual(events.map(({ type }) => type), ["COUPON_CREATED", "COUPON_UPDATED", "COUPON_ACTIVATED", "COUPON_DEACTIVATED", "COUPON_ARCHIVED"]);
    assert.ok(events.every(({ actor, requestId, createdAt, label }) => String(actor) === admin.user.id && requestId && createdAt && label === "AUDIT-ME"));
    assert.deepEqual(events[1].fields, ["discountBasisPoints"]);
  });

  await t.test("the admin list searches and filters, and impossible rules are refused by field", async () => {
    await create("LATER", { startsAt: new Date(Date.now() + day / 2) });
    await create("ENDED", { startsAt: new Date(Date.now() - 2 * day), expiresAt: new Date(Date.now() - day) });
    await create("RUNNING", { description: "Paneer week" });
    const codes = async (query) => (await admin.get(`/coupons?${query}`)).map(({ code }) => code);
    assert.deepEqual(await codes("phase=scheduled"), ["LATER"]);
    assert.deepEqual(await codes("phase=expired"), ["ENDED"]);
    assert.deepEqual(await codes("phase=running"), ["RUNNING"]);
    assert.deepEqual(await codes("phase=archived"), ["AUDIT-ME"]);
    assert.deepEqual(await codes("q=paneer%20week"), ["RUNNING"]);
    assert.deepEqual(await codes("q=.*"), [], "The search text is not a pattern.");
    assert.equal((await codes("")).includes("AUDIT-ME"), false);
    failed(await admin.send("POST", "/coupons", rule("running")), 409, "CONFLICT");
    for (const fields of [{ discountBasisPoints: null }, { discountType: "fixed" }, { expiresAt: new Date(Date.now() - 2 * day) }, { totalLimit: 1, perCustomerLimit: 2 }, { productIds: ["b".repeat(24)] }]) {
      const reply = await admin.send("POST", "/coupons", rule("BROKEN", fields));
      failed(reply, 422, "VALIDATION_ERROR");
      assert.ok(reply.error.details[0].field.startsWith("body."), JSON.stringify(reply.error));
    }
    const fixed = await create("SWITCH", { discountType: "fixed", discountBasisPoints: undefined, amountMinor: 5000 });
    const switched = await admin.change("coupons", fixed, { discountType: "percentage", discountBasisPoints: 500 });
    assert.deepEqual([switched.amountMinor, switched.discountBasisPoints], [undefined, 500]);
  });

  await t.test("the known selection costs 48,330 paise after 10 percent everywhere", async () => {
    await create("TENOFF");
    const buyer = await person("regression");
    const { revision } = ok(await guest.request("/products/palak-paneer"));
    const quote = ok(await guest.post("/products/palak-paneer/quote", { variantId: small.id, quantity: 1, addOns: palakLine.addOns, productRevision: revision }));
    assert.equal(quote.subtotalMinor, 53_700);
    const expected = { currency: "INR", subtotalMinor: 53_700, discountMinor: 5370, totalMinor: 48_330 };
    assert.deepEqual(ok(await preview([palakLine], "tenoff")).pricing, expected);
    ok(await buyer.send("POST", "/cart/merge", { items: [palakLine] }, { "Idempotency-Key": randomUUID() }));
    assert.deepEqual(ok(await apply(buyer, "TENOFF")).pricing, expected);
    const again = await cart(await api.login("regression@example.test"));
    assert.deepEqual([again.pricing, again.coupon, again.items[0].discountMinor], [expected, { code: "TENOFF", applied: true }, 5370]);
    assert.equal(ok(await admin.client.post("/admin/coupons/preview", { discountType: "percentage", discountBasisPoints: 1000, sampleMinor: 53_700 })).totalMinor, 48_330);
    assert.equal(await models.CouponRedemption.countDocuments(), 0, "Applying and previewing use nothing up.");
  });

  await t.test("a restricted coupon discounts only its lines, and is checked again after each change", async () => {
    await create("PANEER", { categoryIds: [categories.paneer.id], minimumSubtotalMinor: 60_000 });
    const buyer = await person("restricted");
    await add(buyer, rice, rice.variants[1], { quantity: 5 });
    let reply = await apply(buyer, "PANEER");
    failed(reply, 422, "INVALID_COUPON");
    assert.match(reply.error.message, /part of this offer/);
    await add(buyer, palak);
    reply = await apply(buyer, "PANEER");
    assert.match(reply.error.message, /₹600\.00/, "The rice does not count for the minimum.");
    let view = await add(buyer, palak);
    view = ok(await apply(buyer, "PANEER"));
    const share = Object.fromEntries(view.items.map(({ kit, discountMinor }) => [kit.slug, discountMinor]));
    assert.deepEqual([share, view.pricing.discountMinor], [{ "lemon-rice": 0, "palak-paneer": 9960 }, 9960]);
    const line = view.items.find(({ kit }) => kit.slug === "palak-paneer");
    view = ok(await buyer.send("PATCH", `/cart/items/${line.id}`, { version: view.version, quantity: 1 }));
    assert.deepEqual([view.coupon.applied, view.coupon.reason, view.pricing.discountMinor, view.canCheckout], [false, "MINIMUM_NOT_MET", 0, false]);
    view = ok(await buyer.send("DELETE", "/cart/coupon", { version: view.version }));
    assert.deepEqual([view.coupon, view.canCheckout], [null, true]);
  });

  await t.test("one coupon at a time, and an ended one stops counting at once", async () => {
    const first = await create("FIRSTONE"), second = await create("SECONDONE", { discountType: "fixed", discountBasisPoints: undefined, amountMinor: 100_000_00 });
    const buyer = await person("single");
    await add(buyer, palak);
    ok(await apply(buyer, "FIRSTONE"));
    let view = ok(await apply(buyer, "SECONDONE"));
    assert.deepEqual([view.coupon.code, view.pricing.discountMinor, view.pricing.totalMinor], ["SECONDONE", 49_800, 0], "Never below zero.");
    await admin.change("coupons", second, { state: "inactive" });
    view = await cart(buyer);
    assert.deepEqual([view.coupon.applied, view.coupon.reason, view.pricing.totalMinor], [false, "UNAVAILABLE", 49_800]);
    ok(await apply(buyer, "FIRSTONE"));
    await admin.change("coupons", first, { expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await cart(buyer)).coupon.reason, "EXPIRED");
  });

  await t.test("a guest sees a safe answer and signs in for personal limits", async () => {
    await create("PERSONAL", { perCustomerLimit: 1 });
    for (const [code, reason] of [["PERSONAL", "SIGN_IN_REQUIRED"], ["NO-SUCH-CODE", "UNAVAILABLE"], ["LATER", "UNAVAILABLE"], ["AUDIT-ME", "UNAVAILABLE"], ["ENDED", "EXPIRED"]]) {
      const view = ok(await preview([palakLine], code));
      assert.deepEqual([view.coupon.reason, view.pricing.discountMinor], [reason, 0], code);
    }
    const buyer = await person("personal");
    assert.equal(ok(await preview([palakLine], "PERSONAL", buyer)).pricing.discountMinor, 5370);
    for (const path of ["/coupons", "/coupons/PERSONAL"]) assert.equal((await guest.request(path)).status, 404);
    failed(await guest.request("/cart/coupons"), 401, "AUTH_REQUIRED");
    assert.equal((await buyer.request("/cart/coupons")).status, 404);
  });

  /* ---------- Uses ---------- */

  const userId = () => new mongoose.Types.ObjectId();
  const hold = (coupon, user, operationId = randomUUID(), fields = {}) => commerceTransaction((session) => holdRedemption({ coupon: coupon.id, user, operationId, amountMinor: 100, ttlSeconds: 600, ...fields }, session));
  const confirm = (operationId, order) => commerceTransaction((session) => confirmRedemption(operationId, { order }, session));
  const release = (operationId) => commerceTransaction((session) => releaseRedemption(operationId, { reason: "Test" }, session));
  const settled = async (promises) => {
    const results = await Promise.allSettled(promises);
    return { won: results.filter(({ status }) => status === "fulfilled"), codes: results.flatMap(({ reason }) => reason ? [reason.code] : []) };
  };

  await t.test("simultaneous holds never pass the total or the personal limit", async () => {
    const last = await create("LASTTHREE", { totalLimit: 3 });
    const race = await settled(Array.from({ length: 8 }, () => hold(last, userId())));
    assert.deepEqual([race.won.length, race.codes], [3, Array(5).fill("INVALID_COUPON")]);
    assert.deepEqual((await read(last)).usage, { used: 0, held: 3, discountMinor: 0 });
    const own = await create("TWICE", { perCustomerLimit: 2 }), customer = userId();
    const personal = await settled(Array.from({ length: 5 }, () => hold(own, customer)));
    assert.equal(personal.won.length, 2);
    await hold(own, userId());
  });

  await t.test("hold, confirm, and release can be repeated, and give a use back exactly once", async () => {
    const coupon = await create("REPEAT", { totalLimit: 1 }), customer = userId(), order = userId(), operation = randomUUID();
    const same = await Promise.all(Array.from({ length: 4 }, () => hold(coupon, customer, operation)));
    assert.equal(new Set(same.map(({ id }) => id)).size, 1);
    await assert.rejects(hold(coupon, customer, operation, { amountMinor: 200 }), { code: "IDEMPOTENCY_CONFLICT" });
    await Promise.all([confirm(operation, order), confirm(operation, order)]);
    await assert.rejects(confirm(operation, userId()), { code: "IDEMPOTENCY_CONFLICT" });
    assert.deepEqual((await read(coupon)).usage, { used: 1, held: 0, discountMinor: 100 });
    await assert.rejects(hold(coupon, userId()), { code: "INVALID_COUPON" });
    await Promise.all([release(operation), release(operation)]);
    await assert.rejects(confirm(operation, order), { code: "REDEMPTION_CLOSED" });
    await assert.rejects(hold(coupon, customer, operation), { code: "REDEMPTION_CLOSED" });
    await assert.rejects(release(randomUUID()), { code: "REDEMPTION_NOT_FOUND" });
    const next = randomUUID();
    await hold(coupon, userId(), next);
    await models.CouponRedemption.collection.updateOne({ operationId: next }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(confirm(next, order), { code: "REDEMPTION_CLOSED" });
    await hold(coupon, userId());
    await assert.rejects(holdRedemption({}, null), /needs a transaction/);
  });

  await t.test("an order uses the coupon, a failed one does not, and cancelling gives it back", async () => {
    const coupon = await create("ORDERED", { totalLimit: 1 });
    const slot = await testSlot(await testZone({ baseFeeMinor: 0 }), { capacity: 9 });
    const ready = async (name) => {
      const buyer = await person(name);
      const address = ok(await buyer.post("/users/me/addresses", testAddress()), 201);
      await add(buyer, palak, small, { addOns: palakLine.addOns });
      const { version } = ok(await apply(buyer, "ORDERED")), steps = checkoutSteps(buyer.send);
      return { buyer, address, version, steps, quote: ok(await steps.quote(address, slot, version)) };
    };
    const contenders = [await ready("order-one"), await ready("order-two")];
    const replies = await Promise.all(contenders.map(({ steps, address, version, quote }) => steps.prepare(address, slot, version, quote.fingerprint)));
    assert.deepEqual(replies.map(({ status }) => status).sort(), [201, 422], JSON.stringify(replies.map(({ error }) => error)));
    const won = contenders[replies.findIndex(({ status }) => status === 201)], lost = contenders.find((entry) => entry !== won);
    assert.deepEqual((await read(coupon)).usage, { used: 0, held: 1, discountMinor: 0 }, "A prepared checkout only holds the use.");
    assert.equal((await cart(won.buyer)).coupon.applied, true, "Nobody competes with their own hold.");
    ok(await won.steps.order(replies.find(({ status }) => status === 201).data.id), 201);
    const order = await models.Order.findOne({ user: won.buyer.user.id });
    const redemption = await models.CouponRedemption.findById(order.couponRedemption);
    assert.deepEqual([order.pricing.totalMinor, redemption.state, String(redemption.order), redemption.amountMinor], [48_330, "CONFIRMED", order.id, 5370]);
    assert.deepEqual((await read(coupon)).usage, { used: 1, held: 0, discountMinor: 5370 });
    assert.equal(await models.Order.countDocuments({ user: lost.buyer.user.id }), 0);
    const view = await cart(lost.buyer);
    assert.deepEqual([view.coupon.reason, view.items.length], ["USED_UP", 1], "The cart stays.");

    const { version } = ok(await won.buyer.request(`/orders/${order.orderNumber}`));
    ok(await won.buyer.post(`/orders/${order.orderNumber}/cancel`, { version }));
    assert.equal((await models.CouponRedemption.findById(redemption.id)).state, "RELEASED");
    assert.equal((await cart(lost.buyer)).coupon.applied, true);

    // An order from before redemption records counts through its saved discount.
    const { _id, ...old } = order.toObject();
    assert.ok(_id);
    await models.Order.collection.insertOne({ ...old, couponRedemption: undefined, orderNumber: `${old.orderNumber}X`, checkoutSession: undefined, checkoutQuote: userId(), idempotencyKey: randomUUID(), status: "delivered" }, { ignoreUndefined: true });
    assert.deepEqual((await read(coupon)).usage, { used: 1, held: 0, discountMinor: 5370 });
    assert.equal((await cart(lost.buyer)).coupon.reason, "USED_UP");
    const reactivated = await admin.change("coupons", await read(coupon), { totalLimit: 2 });
    assert.equal(reactivated.totalLimit, 2);
    const priceChange = await admin.change("add-ons", (await admin.get("/add-ons?q=roti"))[0], { priceMinor: 4000 });
    failed(await lost.steps.quote(lost.address, slot, (await cart(lost.buyer)).version), 409, "CART_REVIEW_REQUIRED");
    await admin.change("add-ons", priceChange, { priceMinor: 3900 });
  });

  await t.test("guessing codes is slowed down, while ordinary previews go on", async () => {
    const base = await api.listen(api.config, { limitScale: 1 });
    const visitor = browser(base);
    for (let attempt = 0; attempt < 18; attempt += 1) assert.equal((await preview([palakLine], "TENOFF", visitor)).status, 200, "A valid code is never counted.");
    for (let attempt = 0; attempt < 15; attempt += 1) assert.equal((await preview([palakLine], `GUESS-${attempt}`, visitor)).status, 200);
    failed(await preview([palakLine], "GUESS-X", visitor), 429, "RATE_LIMITED");
    failed(await preview([palakLine], "TENOFF", visitor), 429, "RATE_LIMITED");
    assert.equal((await preview([palakLine], undefined, visitor)).status, 200);
    const events = await models.SecurityEvent.find({ type: "COUPON_GUESSING" }).lean();
    assert.equal(events.length, 1);
    assert.equal(/GUESS-|127\.0\.0\.1/.test(JSON.stringify(events)), false, "Neither the code nor the address is stored.");
  });
});
