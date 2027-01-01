import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";
import { checkDelivery } from "../src/services/delivery-check.js";
import { sweepCheckouts } from "../src/services/hold-sweep.js";
import { startInventoryJobs } from "../src/services/inventory-jobs.js";
import { browser, needsMongo } from "../test-support/api.js";
import { failed, ok, startShop } from "../test-support/checkout.js";
import { checkoutSteps, testAddress } from "../test-support/delivery.js";

test("a checkout from the quote to the end of its holds", needsMongo, async (t) => {
  const shop = await startShop(t, "checkout"), { api, admin, models, palak, zone, ingredients, places, person, runOut } = shop;
  const holds = async (slot) => [await shop.reserved(ingredients.paneer), await places(slot)];

  await t.test("the quote gives the known total, and writes nothing", async () => {
    await shop.coupon("TENOFF");
    const buyer = await person("quote"), slot = await shop.slot();
    await buyer.add();
    await buyer.apply("TENOFF");
    const count = async () => Object.fromEntries(await Promise.all(Object.entries(models).map(async ([name, model]) => [name, await model.countDocuments()])));
    const before = [await count(), await holds(slot)];
    const quotes = [ok(await buyer.quote(slot)), ok(await buyer.quote(slot))];
    assert.deepEqual(quotes[0].pricing, { currency: "INR", subtotalMinor: 53_700, discountMinor: 5370, deliveryMinor: 4900, taxMinor: 0, totalMinor: 53_230, taxMode: "inclusive", couponCode: "TENOFF" });
    assert.equal(quotes[0].fingerprint, quotes[1].fingerprint);
    assert.deepEqual([await count(), await holds(slot)], before);
    const text = JSON.stringify(quotes[0]);
    assert.equal(/batch|supplier|cost|heldCapacity|Test area/i.test(text), false, text);
  });

  await t.test("every reason not to deliver has its own answer", async () => {
    const buyer = await person("refused"), slot = await shop.slot(), strict = await shop.slot({ capacity: 0 });
    failed(await buyer.quote(slot), 422, "EMPTY_CART");
    await buyer.add();
    failed(await buyer.quote(strict), 409, "SLOT_UNAVAILABLE");
    failed(await buyer.quote(await shop.slot({ status: "inactive" })), 409, "SLOT_UNAVAILABLE");
    failed(await buyer.quote({ id: "a".repeat(24) }), 409, "SLOT_UNAVAILABLE");
    const { version } = await buyer.cart();
    failed(await buyer.steps.quote(buyer.address, slot, version + 1), 409, "CART_CHANGED");
    failed(await buyer.steps.quote({ id: "a".repeat(24) }, slot, version), 404, "ADDRESS_NOT_FOUND");
    const far = ok(await buyer.post("/users/me/addresses", testAddress({ postalCode: "110001" })), 201);
    failed(await buyer.steps.quote(far, slot, version), 409, "NOT_SERVICEABLE");
    const other = await models.DeliveryZone.create({ name: "Other", postalCodes: ["110001"], status: "active", baseFeeMinor: 0, leadTimeMinutes: 0, deliveryDays: zone.deliveryDays, minimumSubtotalMinor: 90_000 });
    failed(await buyer.steps.quote(far, slot, version), 409, "SLOT_UNAVAILABLE");
    failed(await buyer.steps.quote(far, await shop.slot({}, other), version), 422, "MINIMUM_ORDER");
    await models.DeliveryZone.updateOne({ _id: other._id }, { $set: { paused: true, pauseNote: "Road works" } });
    failed(await buyer.steps.quote(far, slot, version), 409, "DELIVERY_PAUSED");
    failed(await buyer.post("/checkout/quote", { addressId: buyer.address.id, slotId: slot.id, version, totalMinor: 1 }), 422, "VALIDATION_ERROR");
  });

  await t.test("stock that expires before the delivery does not count for it", async () => {
    const buyer = await person("expiry");
    const { products } = shop, fresh = await admin.create("ingredients", { slug: "herbs", name: "Herbs", baseUnit: "g", allergenCodes: [], allergensReviewed: true });
    const recipe = await admin.create("recipes", { slug: "herb-bowl", name: "Herb bowl", servings: 2, steps: [{ text: "Mix everything.", minutes: 5 }], cookMinutes: 10, spiceLevel: 1, difficulty: "easy", dietType: "vegetarian", ingredients: [{ ingredientId: fresh.id, amount: 10, unit: "g" }], allergensReviewed: true });
    const bowl = await admin.publish(await admin.create("products", { slug: "herb-bowl", name: "Herb bowl", description: "Herbs, ready to cook at home.", categoryIds: [shop.categories.rice.id], recipeId: recipe.id, photos: [{ url: "/palak-paneer.jpg", alt: "Bowl" }], variants: [{ label: "For 2", servings: 2, priceMinor: 9900, enabled: true }], addOns: [] }));
    await admin.receive(fresh, 500, { days: 2 });
    await buyer.add(bowl, {});
    ok(await buyer.quote(await shop.slot({ inHours: 20 })));
    failed(await buyer.quote(await shop.slot({ inHours: 24 * 5 })), 409, "STOCK_UNAVAILABLE");
    assert.ok(products);
  });

  await t.test("preparing holds the ingredients, one place, and the coupon use, and is not an order", async () => {
    const coupon = await shop.coupon("HOLDME", { totalLimit: 5 }), buyer = await person("prepare"), slot = await shop.slot({ capacity: 2 });
    await buyer.add();
    await buyer.apply("HOLDME");
    const session = ok(await buyer.prepare(slot), 201);
    assert.deepEqual([session.status, session.pricing.totalMinor, session.delivery.slotId, session.address.id], ["HELD", 53_230, slot.id, buyer.address.id]);
    assert.ok(Math.abs(Date.parse(session.expiresAt) - Date.parse(session.serverTime) - 900_000) < 5000);
    assert.equal(/batch|allocation|reservation|supplier|recipe"|contentRevision|idempotency|user/i.test(JSON.stringify(session)), false, JSON.stringify(session));
    assert.deepEqual(await holds(slot), [200, [1, 0]], "200 g of paneer and one place.");
    assert.deepEqual((await admin.get(`/coupons/${coupon.id}`)).usage, { used: 0, held: 1, discountMinor: 0 });
    assert.deepEqual([await models.Order.countDocuments(), await models.Payment.countDocuments()], [0, 0]);
    const cart = await buyer.cart();
    assert.deepEqual([cart.items.length, cart.coupon.applied, cart.checkout], [1, true, { id: session.id, expiresAt: session.expiresAt }], "The cart stays, and says that a checkout is open.");
    const stored = await models.CheckoutSession.findById(session.id).lean();
    const reservation = await models.InventoryReservation.findById(stored.inventoryReservation).lean(), place = await models.SlotReservation.findById(stored.slotReservation).lean(), redemption = await models.CouponRedemption.findById(stored.couponRedemption).lean();
    assert.deepEqual([reservation, place, redemption].map(({ state, expiresAt }) => [state, +expiresAt]), Array(3).fill(["HELD", +stored.expiresAt]), "Everything ends at the same moment.");
    assert.equal(stored.purgeAt, undefined, "An open checkout is never removed by itself.");
    await shop.consistent();

    // Reading, also many times, gives no extra time.
    for (let turn = 0; turn < 3; turn += 1) assert.equal((await buyer.read(session.id)).expiresAt, session.expiresAt);
    assert.equal(ok(await buyer.request("/checkout/sessions/current")).id, session.id);
    // Another tab that confirms the same gets the same checkout.
    const again = ok(await buyer.prepare(slot));
    assert.deepEqual([again.id, again.expiresAt], [session.id, session.expiresAt]);
    assert.deepEqual(await holds(slot), [200, [1, 0]]);

    const cancelled = ok(await buyer.cancel(session.id));
    assert.deepEqual([cancelled.status, cancelled.reason.code], ["CANCELLED", "CUSTOMER_CANCELLED"]);
    ok(await buyer.cancel(session.id), 200);
    assert.deepEqual([await holds(slot), (await admin.get(`/coupons/${coupon.id}`)).usage], [[0, [0, 0]], { used: 0, held: 0, discountMinor: 0 }]);
    assert.deepEqual([(await buyer.cart()).items.length, (await buyer.cart()).checkout], [1, null], "Cancelling keeps the cart.");
    assert.equal(ok(await buyer.request("/checkout/sessions/current")), null);
    const audit = (await models.AuditEvent.find({ resource: session.id }).sort({ _id: 1 }).lean()).map(({ type }) => type);
    assert.deepEqual(audit, ["CHECKOUT_CREATED", "CHECKOUT_CANCELLED"]);
    assert.ok((await models.CheckoutSession.findById(session.id).lean()).purgeAt > new Date());
    await shop.consistent();
  });

  await t.test("a request key belongs to one request", async () => {
    const buyer = await person("retry"), slot = await shop.slot(), later = await shop.slot(), key = randomUUID();
    await buyer.add();
    const first = ok(await buyer.prepare(slot, key), 201);
    assert.equal(ok(await buyer.prepare(slot, key)).id, first.id);
    failed(await buyer.prepare(later, key), 409, "IDEMPOTENCY_CONFLICT");
    const { version } = await buyer.cart(), quote = ok(await buyer.quote(slot));
    assert.equal((await buyer.post("/checkout/sessions", { addressId: buyer.address.id, slotId: slot.id, version, fingerprint: quote.fingerprint })).status, 422, "The key is required.");
    // Another slot replaces the open checkout, so nothing is held twice.
    const second = ok(await buyer.prepare(later), 201);
    assert.deepEqual([(await buyer.read(first.id)).reason.code, await places(slot), await places(later)], ["REPLACED", [0, 0], [1, 0]]);
    ok(await buyer.cancel(second.id));
    await shop.consistent();
  });

  await t.test("a detail that changed since the review needs a new confirmation", async () => {
    const buyer = await person("review"), slot = await shop.slot();
    await buyer.add();
    const { version } = await buyer.cart(), quote = ok(await buyer.quote(slot));
    await models.DeliverySlot.updateOne({ _id: slot._id }, { $set: { surchargeMinor: 1000 } });
    const reply = await buyer.steps.prepare(buyer.address, slot, version, quote.fingerprint);
    failed(reply, 409, "QUOTE_CHANGED");
    assert.deepEqual([reply.error.current.pricing.totalMinor, await places(slot)], [quote.pricing.totalMinor + 1000, [0, 0]]);
    failed(await buyer.steps.prepare(buyer.address, slot, version, "f".repeat(64)), 409, "QUOTE_CHANGED");
    const accepted = ok(await buyer.steps.prepare(buyer.address, slot, version, reply.error.current.fingerprint), 201);
    assert.equal(accepted.pricing.totalMinor, quote.pricing.totalMinor + 1000);
    ok(await buyer.cancel(accepted.id));
  });

  await t.test("the end of a hold is final, on reading and in the background", async () => {
    const buyer = await person("late"), slot = await shop.slot({ capacity: 1 });
    await buyer.add();
    const first = ok(await buyer.prepare(slot), 201);
    await runOut(first.id);
    const seen = await buyer.read(first.id);
    assert.deepEqual([seen.status, seen.reason.code, await holds(slot)], ["EXPIRED", "TIME_RAN_OUT", [0, [0, 0]]]);
    failed(await buyer.steps.order(first.id), 409, "CHECKOUT_ENDED");
    const second = ok(await buyer.prepare(slot), 201);
    await runOut(second.id);
    // Nobody looks at it. Several workers find it at the same time, and only one releases it.
    const rounds = await Promise.all(Array.from({ length: 4 }, () => sweepCheckouts({ config: api.config })));
    assert.equal(rounds.reduce((sum, { expired }) => sum + expired, 0), 1);
    assert.deepEqual(await holds(slot), [0, [0, 0]]);
    assert.equal(await models.AuditEvent.countDocuments({ resource: second.id, type: "CHECKOUT_EXPIRED" }), 1);
    // A place that ran out is free for the next customer, even before the worker comes round.
    const third = ok(await buyer.prepare(slot), 201), next = await person("next");
    await runOut(third.id);
    await next.add();
    const taken = await next.steps.prepare(next.address, slot, (await next.cart()).version, "f".repeat(64));
    assert.equal(taken.error.code, "QUOTE_CHANGED", "The overdue place was given back first.");
    await shop.consistent();
  });

  await t.test("a restart finds overdue checkouts again", async () => {
    const buyer = await person("restart"), slot = await shop.slot();
    await buyer.add();
    const session = ok(await buyer.prepare(slot), 201);
    await runOut(session.id);
    const stop = startInventoryJobs({ logger: { warn() {}, info() {}, error() {} }, seconds: 3600, config: api.config });
    await stop();
    assert.deepEqual([(await models.CheckoutSession.findById(session.id).lean()).status, await places(slot)], ["EXPIRED", [0, 0]]);
  });

  await t.test("a checkout ends when its cart, address, area, slot, price, or stock changes, and the cart stays", async () => {
    const buyer = await person("invalid"), slot = await shop.slot(), noted = [];
    await buyer.add();
    const open = async () => ok(await buyer.prepare(slot), 201);
    const endedBy = async (session) => { const { status, reason } = await buyer.read(session.id); noted.push(reason?.code); return [status, reason?.code, await holds(slot)]; };
    const ended = (code) => ["INVALIDATED", code, [0, [0, 0]]];

    let session = await open(), cart = await buyer.cart();
    ok(await buyer.send("PATCH", `/cart/items/${cart.items[0].id}`, { version: cart.version, quantity: 2 }));
    assert.deepEqual(await endedBy(session), ended("CART_CHANGED"));

    session = await open();
    buyer.address = ok(await buyer.send("PATCH", `/users/me/addresses/${buyer.address.id}`, { ...testAddress({ label: "HOME" }), version: buyer.address.version }));
    assert.equal((await buyer.read(session.id)).status, "HELD", "A new label changes nothing about the delivery.");
    buyer.address = ok(await buyer.send("PATCH", `/users/me/addresses/${buyer.address.id}`, { ...testAddress({ label: "HOME", landmark: "Gate 2" }), version: buyer.address.version }));
    assert.deepEqual(await endedBy(session), ended("ADDRESS_CHANGED"));

    session = await open();
    const stored = await admin.get(`/delivery-slots/${slot.id}`);
    failed(await admin.send("PATCH", `/delivery-slots/${slot.id}`, { version: stored.version, state: "inactive" }), 409, "CHECKOUTS_ACTIVE");
    assert.equal((await buyer.read(session.id)).status, "HELD", "Nothing happens to a customer without the administrator saying so.");
    const off = ok(await admin.send("PATCH", `/delivery-slots/${slot.id}`, { version: stored.version, state: "inactive", endCheckouts: true }));
    assert.deepEqual(await endedBy(session), ended("SLOT_UNAVAILABLE"));
    ok(await admin.send("PATCH", `/delivery-slots/${slot.id}`, { version: off.version, state: "active" }));

    session = await open();
    const area = await admin.get(`/delivery-zones/${zone.id}`);
    failed(await admin.send("PATCH", `/delivery-zones/${zone.id}`, { version: area.version, paused: true }), 409, "CHECKOUTS_ACTIVE");
    const paused = ok(await admin.send("PATCH", `/delivery-zones/${zone.id}`, { version: area.version, paused: true, endCheckouts: true }));
    assert.deepEqual(await endedBy(session), ended("DELIVERY_UNAVAILABLE"));
    const live = ok(await admin.send("PATCH", `/delivery-zones/${zone.id}`, { version: paused.version, paused: false }));

    session = await open();
    ok(await admin.send("PATCH", `/delivery-zones/${zone.id}`, { version: live.version, name: "Test area, renamed" }));
    assert.equal((await buyer.read(session.id)).status, "HELD", "An internal name changes nothing for the customer.");
    const product = await admin.get(`/products/${palak.id}`);
    await admin.change("products", product, { variants: product.variants.map(({ id, label, servings, priceMinor, enabled }) => ({ id, label, servings, priceMinor: priceMinor + 100, enabled })) });
    assert.equal((await sweepCheckouts({ config: api.config })).invalidated, 1, "The background job finds a new price.");
    assert.equal((await endedBy(session))[2][0], 0);

    cart = await buyer.cart();
    failed(await buyer.quote(slot), 409, "CART_REVIEW_REQUIRED");
    ok(await buyer.send("DELETE", "/cart", { version: cart.version }));
    await buyer.add();
    session = await open();
    const batches = await models.StockBatch.find({ ingredient: ingredients.spinach.id, reservedMilli: { $gt: 0 } });
    const recall = await admin.client.send("POST", `/admin/inventory/batches/${batches[0].id}/status`, { version: batches[0].__v ?? 0, status: "RECALLED", reason: "Test recall" }, { "Idempotency-Key": randomUUID() });
    ok(recall);
    assert.deepEqual(await endedBy(session), ended("ITEM_UNAVAILABLE"));
    assert.equal((await buyer.cart()).items.length, 1);
    await admin.receive(ingredients.spinach, 20_000);
    assert.equal(new Set(noted).size >= 5, true, noted.join());
    await shop.consistent();
  });

  await t.test("nobody else sees, ends, or uses a checkout, and staff cannot check out", async () => {
    const [owner, stranger] = [await person("holder"), await person("snoop")], slot = await shop.slot();
    await owner.add();
    const session = ok(await owner.prepare(slot), 201);
    failed(await stranger.request(`/checkout/sessions/${session.id}`), 404, "CHECKOUT_NOT_FOUND");
    failed(await stranger.cancel(session.id), 404, "CHECKOUT_NOT_FOUND");
    failed(await stranger.steps.order(session.id), 404, "CHECKOUT_NOT_FOUND");
    assert.equal(ok(await stranger.request("/checkout/sessions/current")), null);
    await stranger.add();
    failed(await stranger.steps.quote(owner.address, slot, (await stranger.cart()).version), 404, "ADDRESS_NOT_FOUND");
    for (const client of [admin.client]) failed(await client.request("/checkout/sessions/current"), 403, "FORBIDDEN");
    const guest = browser(api.base);
    assert.equal((await guest.request(`/checkout/sessions/${session.id}`)).status, 401);
    assert.equal((await owner.request(`/checkout/sessions/${session.id}/cancel`, { method: "POST" })).status, 403, "The CSRF token is required.");
    assert.equal((await owner.read(session.id)).status, "HELD");
    ok(await owner.cancel(session.id));
  });

  await t.test("without a tax rule, no total is promised", async () => {
    const buyer = await person("untaxed"), slot = await shop.slot();
    await buyer.add();
    const base = await api.listen(parseEnv({ ...api.settings, CHECKOUT_TAX_MODE: "" })), client = browser(base);
    ok(await client.post("/auth/login", { email: "untaxed@example.test", password: "correct horse battery staple" }));
    const { version } = await buyer.cart();
    failed(await checkoutSteps(client.send).quote(buyer.address, slot, version), 503, "CHECKOUT_NOT_CONFIGURED");
    failed(await checkoutSteps(client.send).prepare(buyer.address, slot, version, "f".repeat(64)), 503, "CHECKOUT_NOT_CONFIGURED");
    assert.equal(ok(await client.request("/cart")).items.length, 1);
    const added = await api.listen(parseEnv({ ...api.settings, CHECKOUT_TAX_MODE: "additional", CHECKOUT_ITEM_TAX_BPS: "500", CHECKOUT_DELIVERY_TAX_BPS: "1800" })), other = browser(added);
    ok(await other.post("/auth/login", { email: "untaxed@example.test", password: "correct horse battery staple" }));
    const { pricing } = ok(await checkoutSteps(other.send).quote(buyer.address, slot, version));
    assert.deepEqual([pricing.taxMode, pricing.taxMinor, pricing.totalMinor - pricing.taxMinor], ["additional", Math.round(pricing.subtotalMinor * 0.05) + 882, pricing.subtotalMinor + 4900]);
  });

  await t.test("the check names a slot that was changed outside the application", async () => {
    const slot = await shop.slot();
    await models.DeliverySlot.collection.updateOne({ _id: slot._id }, { $set: { heldCapacity: 2 } });
    assert.deepEqual((await checkDelivery()).errors.map(({ code, slotId }) => [code, slotId]), [["HELD_DIFFERS", slot.id]]);
    await models.DeliverySlot.collection.updateOne({ _id: slot._id }, { $set: { heldCapacity: 0 } });
  });
});
