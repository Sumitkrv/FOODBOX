import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import * as models from "../src/models/index.js";
import { prepareCatalogSeed, writeCatalogSeed } from "../src/services/catalog-seed.js";
import { createPasswords } from "../src/services/passwords.js";
import { tokenDigest } from "../src/utils/auth-crypto.js";
import { windowText } from "../src/utils/india-time.js";
import { sendOrderEmails } from "../src/services/order-jobs.js";
import { expirePendingOrders } from "../src/services/order-lifecycle.js";
import { checkStock } from "../src/services/stock-check.js";
import { checkoutSteps, testAddress, testSlot, testZone } from "../test-support/delivery.js";
import { kitsLeft, receive, stockKit } from "../test-support/stock.js";

const mongoUri = process.env.FOODBOX_TEST_MONGODB_URI;
const origin = "https://foodbox.example.test";
const password = "A local commerce test password";
const addressInput = testAddress();

function browser(base) {
  const cookies = new Map();
  async function request(path, method = "GET", body, headers = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        Origin: origin, Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        ...(body !== undefined && { "Content-Type": "application/json" }), ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0], index = pair.indexOf("=");
      if (pair.slice(index + 1)) cookies.set(pair.slice(0, index), pair.slice(index + 1));
      else cookies.delete(pair.slice(0, index));
    }
    if (response.headers.get("content-type")?.startsWith("text/plain")) {
      return { status: response.status, attachment: response.headers.get("content-disposition"), text: await response.text() };
    }
    return { status: response.status, ...(await response.json()) };
  }
  return {
    cookies, request,
    async write(path, method, body, headers) {
      const { data } = await request("/auth/csrf");
      return request(path, method, body, { "X-CSRF-Token": data.csrfToken, ...headers });
    },
  };
}

function requireStatus(result, status = 200) {
  assert.equal(result.status, status, JSON.stringify(result.error));
  return result.data;
}

test("persistent commerce and transactional order checkout", {
  skip: !mongoUri && "Set FOODBOX_TEST_MONGODB_URI to a disposable replica set.",
}, async (t) => {
  const database = `foodbox_commerce_test_${randomUUID().replaceAll("-", "")}`;
  const config = parseEnv({
    NODE_ENV: "test", LOG_LEVEL: "silent", MONGODB_URI: mongoUri, MONGODB_DB_NAME: database,
    AUTH_SECRET: randomBytes(32).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "900",
    CHECKOUT_TAX_MODE: "additional", CHECKOUT_ITEM_TAX_BPS: "500", CHECKOUT_DELIVERY_TAX_BPS: "1000", ORDER_COD_ENABLED: "true",
  });
  await connectDatabase(config);
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    } finally {
      await disconnectDatabase();
    }
  });
  await Promise.all(Object.values(models).map((model) => model.createIndexes()));
  await writeCatalogSeed(await prepareCatalogSeed({ publish: true }));
  const family = await models.MealKit.findOne({ slug: "family-feast" });
  const dal = await models.MealKit.findOne({ slug: "dal-tadka" });
  const passwordHash = await createPasswords(config).hash(password);
  const [first, second] = await models.User.create(["first@example.test", "second@example.test"].map((email) => ({
    name: "Meal Kit Customer", email, passwordHash, status: "ACTIVE", emailVerifiedAt: new Date(),
  })));
  await stockKit(family, 10, first.id);
  await stockKit(dal, 1, first.id);
  const flour = await models.Ingredient.create({ slug: "test-flour", name: "Test flour", baseUnit: "g" });
  await receive(flour.id, 5000, { actor: first.id });
  await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { ingredients: [{ ingredient: flour._id, amount: 80, unit: "g" }] } });
  const logger = {
    info() {},
    warn(details, message) { if (details.fields || details.errorType === "ValidationError") t.diagnostic(`${message} ${JSON.stringify(details)}`); },
    error(details) { t.diagnostic(JSON.stringify(details)); },
  };
  server = createApp(config, { logger }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const customer = browser(base), other = browser(base), guest = browser(base);
  const selection = (kit, extra = {}) => ({
    productId: kit.id, variantId: kit.configurations[0].sku, addOns: [], quantity: 1, ...extra,
  });
  const cart = async (client) => requireStatus(await client.request("/cart"));
  const add = async (client, kit, extra) => requireStatus(await client.write("/cart/items", "POST", selection(kit, extra), { "Idempotency-Key": randomUUID() }));
  const tryAdd = (client, body) => client.write("/cart/items", "POST", body, { "Idempotency-Key": randomUUID() });
  const login = async (client, user) => requireStatus(await client.write("/auth/login", "POST", { email: user.email, password }));
  const zone = await testZone();
  const steps = (client) => checkoutSteps((method, path, body, headers) => client.write(path, method, body, headers));
  const quoteFor = async (client, address, slot) => requireStatus(await steps(client).quote(address, slot, (await cart(client)).version));
  const taken = async (slot) => { const { heldCapacity, committedCapacity } = await models.DeliverySlot.findById(slot.id); return [heldCapacity, committedCapacity]; };
  async function prepareFor(client, address, slot) {
    const { version } = await cart(client);
    const quote = requireStatus(await steps(client).quote(address, slot, version));
    return steps(client).prepare(address, slot, version, quote.fingerprint);
  }
  let defaultAddress, secondaryAddress, deliverySlot;
  let originalOrder;

  await t.test("carts belong to a customer, and the cart cookie of an older guest still opens once", async () => {
    await login(customer, first);
    await login(other, second);
    const added = await add(customer, family, { quantity: 2 });
    assert.equal((await cart(other)).items.length, 0);
    assert.equal((await other.write(`/cart/items/${added.items[0].id}`, "PATCH", { quantity: 1, version: 0 })).status, 404);
    assert.equal((await customer.request("/cart/items", "POST", selection(family))).status, 403);
    assert.equal((await tryAdd(customer, { ...selection(family), priceMinor: 1 })).status, 422);
    assert.equal((await tryAdd(customer, selection(dal, { quantity: 2 }))).status, 409);
    assert.equal((await guest.request("/cart")).status, 401, "A guest cart lives in the browser.");
    assert.equal(guest.cookies.has("foodbox-cart"), false);

    // A cart that the API kept for a guest before Phase 7.
    const token = randomBytes(32).toString("base64url");
    await models.Cart.create({ guestTokenDigest: tokenDigest(token), items: [{ mealKit: family.id, configurationSku: family.configurations[0].sku, addOns: [], quantity: 3 }] });
    guest.cookies.set("foodbox-cart", token);
    assert.deepEqual((await login(guest, first)).cartMerge, { added: 3, skipped: 0 });
    assert.equal(guest.cookies.has("foodbox-cart"), false);
    const merged = await cart(customer);
    assert.equal(merged.items.length, 1);
    assert.equal(merged.items[0].quantity, 5);
    const linePath = `/cart/items/${merged.items[0].id}`;
    const adjusted = requireStatus(await customer.write(linePath, "PATCH", { quantity: 1, version: merged.version }));
    assert.equal(adjusted.items[0].quantity, 1);
    assert.equal((await customer.write(linePath, "PATCH", { quantity: 2, version: merged.version })).status, 409);
    const emptied = requireStatus(await customer.write(linePath, "DELETE", { version: adjusted.version }));
    assert.deepEqual(emptied.items, []);
    await add(customer, family);
    requireStatus(await customer.write("/cart", "DELETE", { version: (await cart(customer)).version }));
    assert.deepEqual((await cart(guest)).items, []);
  });

  await t.test("extras are priced per kit, limited, and part of what makes a line different", async () => {
    await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { maxPerKit: 3 } });
    const roti = (quantity) => ({ addOns: [{ addOnId: "extra-roti", quantity }] });
    const two = await add(guest, family, { ...roti(2), quantity: 2 });
    const line = two.items.at(-1);
    assert.deepEqual([line.addOns[0].quantity, line.unitAmountMinor, line.lineAmountMinor], [2, 59900 + 2 * 3900, 2 * (59900 + 2 * 3900)]);
    assert.equal((await add(guest, family, roti(1))).items.length, two.items.length + 1, "Another quantity of an extra is another line.");
    assert.equal((await add(guest, family, roti(2))).items.length, two.items.length + 1);
    assert.equal((await tryAdd(guest, selection(family, roti(4)))).error.code, "INVALID_SELECTION");
    assert.equal((await tryAdd(guest, selection(family, { addOns: [{ addOnId: "no-such-extra", quantity: 1 }] }))).error.code, "INVALID_SELECTION");
    assert.equal((await tryAdd(guest, selection(family, { addOns: [...roti(1).addOns, ...roti(1).addOns] }))).status, 422);

    // A new price is charged and pointed out. The price that the browser saw is never used.
    await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { priceMinor: 4000 } });
    const changed = (await cart(guest)).items.find(({ id }) => id === line.id);
    assert.deepEqual([changed.unitAmountMinor, changed.previousUnitAmountMinor], [67900, 67700]);
    await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { active: false } });
    assert.equal((await cart(guest)).items.find(({ id }) => id === line.id).state, "ADD_ON_UNAVAILABLE");
    await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { active: true, priceMinor: 3900, maxPerKit: 1 } });
    requireStatus(await guest.write("/cart", "DELETE", { version: (await cart(guest)).version }));

    // A cart from before extras had quantities keeps its line.
    const record = await models.Cart.findOne({ user: first.id, status: "active" });
    await models.Cart.collection.updateOne({ _id: record._id }, { $set: { items: [{
      _id: new mongoose.Types.ObjectId(), mealKit: family._id, configurationSku: family.configurations[0].sku, addOnCodes: ["extra-roti"], quantity: 1,
    }] } });
    const older = await cart(customer);
    assert.deepEqual([older.items[0].state, older.items[0].unitAmountMinor, older.items[0].addOns[0].quantity], ["VALID", 63800, 1]);
    assert.equal((await add(customer, family, roti(1))).items[0].quantity, 2, "The same choice joins the older line.");
    requireStatus(await customer.write("/cart", "DELETE", { version: (await cart(customer)).version }));
  });

  await t.test("wishlist entries are unique and move only when stock is available", async () => {
    const path = `/wishlist/items/${dal.id}`;
    requireStatus(await customer.write(path, "PUT"));
    requireStatus(await customer.write(path, "PUT"));
    assert.equal(requireStatus(await customer.request("/wishlist")).length, 1);
    assert.deepEqual(requireStatus(await other.request("/wishlist")), []);
    const move = { variantId: dal.configurations[0].sku, addOns: [] };
    assert.equal((await other.write(`${path}/move`, "POST", move)).status, 404);
    assert.equal((await customer.write(`${path}/move`, "POST", { ...move, quantity: 2 })).status, 409);
    assert.equal(requireStatus(await customer.request("/wishlist")).length, 1);
    const moved = requireStatus(await customer.write(`${path}/move`, "POST", move));
    assert.equal(moved.items[0].kit.slug, "dal-tadka");
    assert.deepEqual(requireStatus(await customer.request("/wishlist")), []);
    await customer.write("/cart", "DELETE", { version: moved.version });
    await customer.write(path, "PUT");
    await customer.write(path, "DELETE");
    assert.deepEqual(requireStatus(await customer.request("/wishlist")), []);
  });

  await t.test("addresses are editable, validated, private and have one default", async () => {
    assert.equal((await customer.write("/users/me/addresses", "POST", { ...addressInput, postalCode: "bad" })).status, 422);
    defaultAddress = requireStatus(await customer.write("/users/me/addresses", "POST", addressInput), 201);
    secondaryAddress = requireStatus(await customer.write("/users/me/addresses", "POST", { ...addressInput, label: "OTHER", labelName: "Office" }), 201);
    assert.equal(defaultAddress.isDefault, true);
    assert.equal(secondaryAddress.isDefault, false);
    const path = `/users/me/addresses/${secondaryAddress.id}`;
    assert.equal((await other.request(path)).status, 404);
    assert.equal((await other.write(path, "PATCH", { ...addressInput, version: 0 })).status, 404);
    assert.equal((await other.write(path, "DELETE")).status, 404);
    requireStatus(await customer.write(path, "PATCH", { ...addressInput, label: "WORK", version: secondaryAddress.version }));
    requireStatus(await customer.write(`${path}/default`, "PUT"));
    const after = requireStatus(await customer.request("/users/me/addresses"));
    assert.equal(after[0].label, "WORK");
    assert.equal(after.filter(({ isDefault }) => isDefault).length, 1);
    requireStatus(await customer.write(path, "DELETE"));
    assert.equal(requireStatus(await customer.request("/users/me/addresses"))[0].id, defaultAddress.id);
    secondaryAddress = requireStatus(await other.write("/users/me/addresses", "POST", addressInput), 201);
  });

  await t.test("quotes are authoritative and repeat confirmation creates one order and payment", async () => {
    deliverySlot = await testSlot(zone);
    await models.Coupon.create({
      code: "BOX100", status: "active", startsAt: new Date(Date.now() - 5000), expiresAt: new Date(Date.now() + 86_400_000),
      discountType: "fixed", amountMinor: 10000, minimumSubtotalMinor: 50000, firstOrderOnly: true, totalLimit: 1,
    });
    const after = await add(customer, family, { addOns: [{ addOnId: "extra-roti", quantity: 1 }] });
    assert.equal((await customer.write("/cart/coupon", "POST", { code: "WRONG", version: after.version })).status, 422);
    const applied = requireStatus(await customer.write("/cart/coupon", "POST", { code: "box100", version: after.version }));
    assert.equal(applied.pricing.discountMinor, 10000);
    assert.equal((await steps(other).quote(defaultAddress, deliverySlot, 0)).status, 422, "An empty cart has nothing to price.");
    const quote = await quoteFor(customer, defaultAddress, deliverySlot);
    assert.deepEqual(quote.pricing, {
      currency: "INR", subtotalMinor: 63800, discountMinor: 10000, deliveryMinor: 4000, taxMinor: 3090,
      totalMinor: 60890, taxMode: "additional", couponCode: "BOX100",
    });
    assert.deepEqual(await taken(deliverySlot), [0, 0], "A quote holds nothing.");
    const session = requireStatus(await prepareFor(customer, defaultAddress, deliverySlot), 201);
    const placement = { checkoutSessionId: session.id, paymentMethod: "cod", fingerprint: session.fingerprint };
    const place = (body) => customer.write("/orders", "POST", body, { "Idempotency-Key": randomUUID() });
    assert.equal((await place({ ...placement, paymentMethod: "card" })).status, 422);
    assert.equal((await place({ ...placement, totalMinor: 1 })).status, 422);
    assert.equal((await place({ ...placement, items: [] })).status, 422);
    assert.equal((await steps(other).order(session.id)).error.code, "CHECKOUT_NOT_FOUND");
    const results = await Promise.all([customer, guest].map((client) => steps(client).order(session.id)));
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201], JSON.stringify(results));
    assert.equal(results[0].data.orderNumber, results[1].data.orderNumber);
    const order = await models.Order.findOne({ checkoutSession: session.id });
    originalOrder = order;
    assert.equal(order.pricing.totalMinor, 60890);
    const payment = await models.Payment.findOne({ order: order.id });
    assert.equal(payment.status, "pending_collection");
    assert.equal(payment.amountMinor, 60890);
    assert.equal(await models.Payment.countDocuments(), 1);
    assert.equal(await kitsLeft(family), 9);
    const reservation = await models.InventoryReservation.findById(order.reservation);
    assert.deepEqual([reservation.state, String(reservation.order), reservation.lines[0].slug, +reservation.neededUntil], ["COMMITTED", order.id, "family-feast", +deliverySlot.endsAt]);
    assert.deepEqual(await taken(deliverySlot), [0, 1]);
    assert.deepEqual((await cart(customer)).items, []);
    assert.equal(requireStatus(await customer.request(`/orders/${order.orderNumber}`)).delivery.label, windowText(deliverySlot));
  });

  await t.test("separate orders compete for the last kit without overselling or losing a cart", async () => {
    for (const client of [customer, other]) await add(client, dal);
    const results = await Promise.all([[customer, defaultAddress], [other, secondaryAddress]].map(([client, address]) => prepareFor(client, address, deliverySlot)));
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409], JSON.stringify(results));
    const index = results.findIndex(({ status }) => status === 201);
    requireStatus(await steps([customer, other][index]).order(results[index].data.id), 201);
    assert.equal(await kitsLeft(dal), 0);
    assert.equal(await models.InventoryReservation.countDocuments({ "lines.slug": "dal-tadka" }), 1, "The failed order left nothing behind.");
    assert.deepEqual(await taken(deliverySlot), [0, 2]);
    assert.equal((await cart(results[0].status === 409 ? customer : other)).items[0].state, "INSUFFICIENT_STOCK");
  });

  await t.test("a new price ends a prepared checkout and gives everything back", async () => {
    await customer.write("/cart", "DELETE", { version: (await cart(customer)).version });
    await add(customer, family);
    const stock = await kitsLeft(family);
    const session = requireStatus(await prepareFor(customer, defaultAddress, deliverySlot), 201);
    assert.deepEqual([await kitsLeft(family), await taken(deliverySlot)], [stock - 1, [1, 2]]);
    const product = await models.MealKit.findById(family.id);
    product.configurations[0].priceMinor += 100;
    await product.save();
    const result = await steps(customer).order(session.id);
    assert.deepEqual([result.status, result.error.code], [409, "CHECKOUT_ENDED"]);
    assert.deepEqual([await kitsLeft(family), await taken(deliverySlot)], [stock, [0, 2]]);
    assert.equal((await cart(customer)).items[0].unitAmountMinor, 60000);
  });

  await t.test("coupon and delivery capacity remain valid under concurrent confirmations", async () => {
    for (const client of [customer, other]) {
      requireStatus(await client.write("/cart", "DELETE", { version: (await cart(client)).version }));
      await add(client, family);
    }
    const upcoming = await testSlot(zone, { inHours: 26, capacity: 1 });
    await models.Coupon.create({
      code: "ONLYONE", status: "active", startsAt: new Date(Date.now() - 5000), expiresAt: new Date(Date.now() + 86_400_000),
      discountType: "percentage", discountBasisPoints: 1000, totalLimit: 1,
    });
    for (const client of [customer, other]) {
      requireStatus(await client.write("/cart/coupon", "POST", { code: "ONLYONE", version: (await cart(client)).version }));
    }
    async function confirmFor(slot, couponCount) {
      const outcomes = await Promise.all([[customer, defaultAddress], [other, secondaryAddress]].map(([client, address]) => prepareFor(client, address, slot)));
      assert.deepEqual(outcomes.map(({ status }) => status).sort(), [201, couponCount ? 422 : 409], JSON.stringify(outcomes));
      const index = outcomes.findIndex(({ status }) => status === 201);
      requireStatus(await steps([customer, other][index]).order(outcomes[index].data.id), 201);
      return outcomes;
    }
    const orders = await confirmFor(deliverySlot, true);
    assert.equal(await models.Order.countDocuments({ "pricing.couponCode": "ONLYONE" }), 1);
    const winner = orders[0].status === 201 ? customer : other;
    const loser = orders[0].status === 201 ? other : customer;
    requireStatus(await loser.write("/cart/coupon", "DELETE", { version: (await cart(loser)).version }));
    await add(winner, family);
    await confirmFor(upcoming, false);
    assert.deepEqual(await taken(upcoming), [0, 1]);
  });

  async function newOrder(client, address, kit = family) {
    requireStatus(await client.write("/cart", "DELETE", { version: (await cart(client)).version }));
    await add(client, kit);
    const slot = await testSlot(zone, { inHours: 23, capacity: 2 });
    const session = requireStatus(await prepareFor(client, address, slot), 201);
    const creation = requireStatus(await steps(client).order(session.id), 201);
    return { slot, order: await models.Order.findOne({ orderNumber: creation.orderNumber }) };
  }

  const admin = browser(base);
  const pathOf = (order) => `/orders/${order.orderNumber}`;
  const act = (path, name, body, key = randomUUID()) => admin.write(`${path}/${name}`, "POST", body, { "Idempotency-Key": key });
  const step = (path, body, key) => act(path, "transition", body, key);

  await t.test("only the owner can view, track, download, cancel or reorder, and only staff can fulfill", async () => {
    const staff = await models.User.create({ role: "ADMIN", status: "ACTIVE", name: "Fulfillment Staff", email: "staff@example.test", passwordHash, emailVerifiedAt: new Date() });
    await login(admin, staff);
    const path = pathOf(originalOrder);
    const details = requireStatus(await customer.request(path));
    assert.equal(details.canCancel, true);
    assert.equal(details.address.recipientName, addressInput.recipientName);
    assert.equal(details.history[0].status, "confirmed");
    assert.equal(details.history[0].actor, undefined);
    for (const suffix of ["", "/tracking", "/receipt"]) {
      assert.equal((await other.request(path + suffix)).status, 404);
    }
    assert.equal((await browser(base).request(`${path}/tracking`)).status, 401);
    assert.equal((await other.write(`${path}/cancel`, "POST", { version: details.version })).status, 404);
    assert.equal((await other.write(`${path}/reorder`, "POST", {}, { "Idempotency-Key": randomUUID() })).status, 404);
    assert.equal((await customer.write(`${path}/cancel`, "POST", { version: details.version, paymentStatus: "captured" })).status, 422);
    assert.equal((await customer.write(`/admin${path}/transition`, "POST", { status: "preparing", version: details.version })).status, 403);
    assert.equal((await customer.request("/admin/orders")).status, 403);
    const tracking = requireStatus(await customer.request(`${path}/tracking`));
    assert.equal(tracking.address, undefined);
    assert.equal(tracking.timeline[0].status, "confirmed");
    const receipt = await customer.request(`${path}/receipt`);
    assert.equal(receipt.status, 200);
    assert.match(receipt.attachment, /attachment.*receipt\.txt/);
    assert.match(receipt.text, /FOODBOX ORDER DETAILS/);
    assert.ok(receipt.text.includes("608.90"));
    const search = requireStatus(await admin.request(`/admin/orders?q=${originalOrder.orderNumber.slice(0, 12)}&status=confirmed&paymentStatus=pending_collection`));
    assert.equal(search[0].orderNumber, originalOrder.orderNumber);
    assert.equal(search[0].customer.email, first.email);
    assert.equal(search[0].payment.status, "pending_collection");
    assert.ok(requireStatus(await admin.request(`/admin/orders?q=${encodeURIComponent(first.email)}&limit=1`)).length);
    assert.deepEqual(requireStatus(await admin.request("/admin/orders?q=.*")), [], "A search is text, never a pattern.");
    assert.equal((await admin.request("/admin/orders?q[$ne]=1")).status, 422);
  });

  await t.test("fulfillment is ordered, audited, versioned and independent of cash collection", async () => {
    const path = `/admin${pathOf(originalOrder)}`;
    const get = async () => requireStatus(await admin.request(path));
    const begin = await get();
    assert.equal(begin.customer.name, first.name);
    assert.equal(begin.payment.status, "pending_collection");
    const cash = { amountMinor: 60890 };
    assert.equal((await admin.write(`${path}/cod-collection`, "POST", cash, { "Idempotency-Key": randomUUID() })).error.code, "CASH_COLLECTION_UNAVAILABLE");
    assert.equal((await step(path, { status: "packed", version: begin.version, packingConfirmed: true })).error.code, "INVALID_ORDER_TRANSITION");
    const statuses = ["preparing", "packed", "out_for_delivery", "delivered"];
    let current = begin;
    for (const status of statuses) {
      if (status === "packed") {
        assert.equal((await step(path, { status, version: current.version, packingConfirmed: true })).error.code, "INVENTORY_NOT_ISSUED");
        current = requireStatus(await act(path, "issue-inventory", { version: current.version }));
        assert.deepEqual([current.status, current.stockState], ["preparing", "consumed"], "Issuing takes the ingredients.");
        assert.equal((await step(path, { status, version: current.version })).status, 422, "Packing needs a confirmation.");
      }
      current = requireStatus(await step(path, { status, version: current.version, ...(status === "packed" && { packingConfirmed: true }) }));
      assert.equal(current.status, status);
      assert.equal(current.payment.status, "pending_collection");
      assert.equal(current.history.at(-1).source, "admin");
      if (status === "preparing") {
        assert.equal((await step(path, { status: "packed", version: begin.version, packingConfirmed: true })).error.code, "ORDER_CHANGED");
        assert.equal((await customer.write(`${pathOf(originalOrder)}/cancel`, "POST", { version: current.version })).error.code, "CANCELLATION_UNAVAILABLE");
      }
    }
    const stored = await models.Order.findById(originalOrder.id);
    assert.deepEqual([stored.stockState, (await models.InventoryReservation.findById(stored.reservation)).state], ["consumed", "CONSUMED"], "The ingredients stay consumed.");
    assert.deepEqual(current.history.filter(({ event }) => event !== "ORDER_INGREDIENTS_ISSUED").map(({ status }) => status), ["confirmed", ...statuses]);
    assert.ok(current.history.every(({ at }) => Number.isFinite(Date.parse(at))));
    assert.ok(current.deliveredAt);
    assert.equal(current.canCancel, false);
    assert.deepEqual(current.actions, ["collect-cash"]);
    const collection = { "Idempotency-Key": randomUUID() };
    const collected = requireStatus(await admin.write(`${path}/cod-collection`, "POST", cash, collection));
    assert.equal(collected.status, "delivered");
    assert.equal(collected.payment.status, "collected");
    assert.equal(collected.payment.capturedMinor, 60890);
    assert.equal(collected.history.length, 6);
    assert.equal(requireStatus(await admin.write(`${path}/cod-collection`, "POST", cash, collection)).payment.capturedAt, collected.payment.capturedAt);
  });

  await t.test("simultaneous cancellation releases inventory, delivery capacity and pending payment once", async () => {
    const { order, slot } = await newOrder(customer, defaultAddress);
    const path = pathOf(order);
    const stock = () => kitsLeft(family);
    const afterCheckout = await stock();
    const outcomes = await Promise.all([customer, guest].map((client) => client.write(`${path}/cancel`, "POST", { version: order.__v, reason: "Change of plans" })));
    assert.deepEqual(outcomes.map(({ status }) => status), [200, 200], JSON.stringify(outcomes));
    assert.deepEqual(outcomes[0].data.history.map(({ status }) => status), ["confirmed", "cancelled"]);
    assert.equal(outcomes[0].data.payment.status, "cancelled");
    assert.equal(await stock(), afterCheckout + 1);
    assert.deepEqual(await taken(slot), [0, 0]);
    assert.equal(await models.OrderEmail.countDocuments({ order: order.id, status: "cancelled" }), 1);

    const replacement = await newOrder(customer, defaultAddress);
    const adminPath = `/admin${pathOf(replacement.order)}`;
    const preparing = requireStatus(await step(adminPath, { status: "preparing", version: replacement.order.__v }));
    assert.equal((await act(adminPath, "cancel", { version: preparing.version })).status, 422);
    assert.equal((await step(adminPath, { status: "cancelled", version: preparing.version, reason: "Kitchen closure" })).status, 422);
    const cancelled = requireStatus(await act(adminPath, "cancel", { version: preparing.version, reason: "Kitchen closure" }));
    assert.equal(cancelled.history.at(-1).reason, "Kitchen closure");
    assert.deepEqual(await taken(replacement.slot), [0, 0]);
  });

  await t.test("ingredients of a packed order do not return to the stock when it is cancelled", async () => {
    const { order, slot } = await newOrder(customer, defaultAddress);
    const adminPath = `/admin${pathOf(order)}`;
    const afterCheckout = await kitsLeft(family);
    let { version } = requireStatus(await step(adminPath, { status: "preparing", version: order.__v }));
    ({ version } = requireStatus(await act(adminPath, "issue-inventory", { version })));
    ({ version } = requireStatus(await step(adminPath, { status: "packed", version, packingConfirmed: true })));
    const cancelled = requireStatus(await act(adminPath, "cancel", { version, reason: "The customer is not at home" }));
    assert.equal(cancelled.status, "cancelled");
    assert.equal(await kitsLeft(family), afterCheckout, "Staff decide what can still be used.");
    const stored = await models.Order.findById(order.id);
    assert.deepEqual([stored.stockState, (await models.InventoryReservation.findById(stored.reservation)).state], ["consumed", "CONSUMED"]);
    assert.deepEqual(await taken(slot), [0, 0]);
  });

  await t.test("reorder adds available items at current prices and reports unavailable quantities", async () => {
    const path = pathOf(originalOrder);
    requireStatus(await customer.write("/cart", "DELETE", { version: (await cart(customer)).version }));
    const reorder = (key = randomUUID()) => customer.write(`${path}/reorder`, "POST", {}, { "Idempotency-Key": key });
    const key = randomUUID();
    const result = requireStatus(await reorder(key));
    const again = requireStatus(await reorder(key));
    assert.deepEqual([again.replayed, again.added, again.cart.items[0].quantity], [true, 1, 1], "The same key adds nothing twice.");
    assert.equal(result.added, 1);
    assert.deepEqual([result.items[0].previousUnitMinor, result.items[0].unitMinor, result.items[0].priceChanged, result.cart.items[0].state], [63800, 63900, true, "PRICE_CHANGED"]);
    assert.equal(result.cart.items[0].unitAmountMinor, 63900);
    const kit = await models.MealKit.findById(family.id);
    kit.status = "archived";
    await kit.save();
    const unavailable = requireStatus(await reorder());
    assert.equal(unavailable.added, 0);
    assert.equal(unavailable.items[0].requested, 1);
    assert.equal(unavailable.cart.items[0].quantity, 1);
    kit.status = "published";
    await kit.save();
  });

  await t.test("expiry releases unpaid allocations and leaves authorized attempts available for reconciliation", async () => {
    const expired = await newOrder(customer, defaultAddress);
    const authorized = await newOrder(customer, defaultAddress);
    const due = new Date(Date.now() - 60_000);
    await models.Order.collection.updateMany({ _id: { $in: [expired.order._id, authorized.order._id] } }, { $set: {
      status: "pending_payment", paymentDueAt: due, history: [{ status: "pending_payment", at: due, source: "checkout" }],
    } });
    await models.Payment.updateOne({ order: authorized.order._id }, { $set: { status: "authorized" } });
    const stock = () => kitsLeft(family);
    const before = await stock();
    await Promise.all([expirePendingOrders(logger), expirePendingOrders(logger)]);
    const after = await models.Order.findById(expired.order.id);
    assert.equal(after.status, "cancelled");
    assert.equal(after.stockState, "released");
    assert.equal((await models.OrderStatusHistory.findOne({ order: after.id }).sort({ sequence: -1 })).source, "system");
    assert.equal(await stock(), before + 1);
    assert.deepEqual(await taken(expired.slot), [0, 0]);
    assert.equal((await models.Order.findById(authorized.order.id)).status, "pending_payment");
    assert.deepEqual(await taken(authorized.slot), [0, 1]);
  });

  await t.test("committed order emails are claimed once and retried when delivery fails", async () => {
    const delivered = [];
    let failOnce = true;
    const options = { logger, appOrigin: origin, limit: 100, sendMail: async (message) => {
      if (failOnce && message.subject.includes(`order confirmed · ${originalOrder.orderNumber}`)) {
        failOnce = false;
        throw new Error("Test SMTP outage");
      }
      delivered.push(message);
    } };
    await Promise.all([sendOrderEmails(options), sendOrderEmails(options)]);
    const confirmation = await models.OrderEmail.findOne({ order: originalOrder.id, status: "confirmed" });
    assert.equal(confirmation.attempts, 1);
    assert.equal(confirmation.sentAt, undefined);
    assert.ok(confirmation.availableAt > new Date());
    await models.OrderEmail.updateOne({ _id: confirmation.id }, { $set: { availableAt: new Date() } });
    await Promise.all([sendOrderEmails(options), sendOrderEmails(options)]);
    const messages = delivered.filter(({ subject }) => subject.includes(originalOrder.orderNumber));
    assert.equal(messages.length, 5);
    assert.equal(new Set(messages.map(({ subject }) => subject)).size, 5);
    assert.ok(messages.every(({ to, text }) => to === first.email && text.includes(`${origin}/dashboard/orders/${originalOrder.orderNumber}`)));
    assert.equal((await models.OrderEmail.findById(confirmation.id)).attempts, 2);
  });

  await t.test("after all orders, every balance matches the ledger and the reservations", async () => {
    const result = await checkStock();
    assert.deepEqual([result.errors, result.notices.filter(({ code }) => code !== "OVERDUE_HOLD")], [[], []]);
    assert.ok(result.movements > 10);
  });
});
