import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import { operations } from "../src/docs/operations.js";
import * as responses from "../src/docs/responses.js";
import * as models from "../src/models/index.js";
import { prepareCatalogSeed, writeCatalogSeed } from "../src/services/catalog-seed.js";
import { createPasswords } from "../src/services/passwords.js";
import { weekdays } from "../src/utils/delivery-fields.js";
import { dayOf } from "../src/utils/india-time.js";
import { testAddress } from "../test-support/delivery.js";
import { inDays, stockEverything } from "../test-support/stock.js";

const mongoUri = process.env.FOODBOX_TEST_MONGODB_URI;
const origin = "https://foodbox.example.test";
const password = "A local contract test password";

test("live responses match the API reference", {
  skip: !mongoUri && "Set FOODBOX_TEST_MONGODB_URI to a disposable replica set.",
}, async (t) => {
  const database = `foodbox_contract_test_${randomUUID().replaceAll("-", "")}`;
  const config = parseEnv({
    NODE_ENV: "test", LOG_LEVEL: "silent", MONGODB_URI: mongoUri, MONGODB_DB_NAME: database,
    AUTH_SECRET: randomBytes(32).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "1000", CHECKOUT_TAX_MODE: "inclusive", ORDER_COD_ENABLED: "true",
  });
  await connectDatabase(config);
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => { server.close(resolve); });
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });
  await Promise.all(Object.values(models).map((model) => model.createIndexes()));
  await writeCatalogSeed(await prepareCatalogSeed({ publish: true }));
  const passwordHash = await createPasswords(config).hash(password);
  const [buyer, staff] = await models.User.create([["buyer", "CUSTOMER"], ["admin", "ADMIN"], ["agent", "DELIVERY_AGENT"]].map(([name, role]) => ({
    name, role, passwordHash, status: "ACTIVE", email: `${name}@example.test`, emailVerifiedAt: new Date(),
  })));
  await stockEverything(staff.id);
  const flour = await models.Ingredient.create({ slug: "test-flour", name: "Test flour", baseUnit: "g" });
  await models.AddOn.updateOne({ slug: "extra-roti" }, { $set: { ingredients: [{ ingredient: flour._id, amount: 80, unit: "g" }] } });
  await models.SubscriptionPlan.create({
    code: "weekly", version: 1, name: "Weekly", description: "Test plan", status: "published", servingsPerMeal: 2, mealsPerBox: 3,
    intervalWeeks: 1, selectionCutoffHours: 48, priceMinor: 90000,
  });
  server = createApp(config, { sendMail: async () => {} }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const checked = new Set();

  function client() {
    const cookies = new Map();
    async function send(method, path, body, headers = {}) {
      const response = await fetch(base + path, {
        method, body: body && JSON.stringify(body),
        headers: { Origin: origin, Cookie: [...cookies].map((pair) => pair.join("=")).join("; "), ...(body && { "Content-Type": "application/json" }), ...headers },
      });
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
        if (value) cookies.set(name, value); else cookies.delete(name);
      }
      return response;
    }
    // Calls a documented operation and parses the reply with its documented schema.
    return async (operation, values = {}, body, expected) => {
      const [verb, template] = operation.split(" ");
      const entry = operations.find(({ method, path }) => method === verb.toLowerCase() && path === template);
      assert.ok(entry, `${operation} is not documented`);
      const { query, headers, ...params } = values;
      const path = template.replace(/:(\w+)/g, (match, name) => params[name]) + (query ? `?${new URLSearchParams(query)}` : "");
      const csrf = verb === "GET" ? {} : { "X-CSRF-Token": (await (await send("GET", "/auth/csrf")).json()).data.csrfToken };
      const response = await send(verb, path, body, { ...csrf, ...headers });
      if (expected) {
        assert.equal(response.status, expected, operation);
        return (await response.json()).error;
      }
      if (entry.text) {
        assert.equal(response.status, 200);
        checked.add(operation);
        return response.text();
      }
      const reply = await response.json();
      assert.equal(response.status, entry.status ?? 200, `${operation} ${JSON.stringify(reply.error)}`);
      const list = Array.isArray(entry.data);
      const schema = responses[list ? entry.data[0] : entry.data];
      for (const item of list ? reply.data : [reply.data]) {
        const result = schema.safeParse(item);
        assert.ok(result.success, `${operation} differs from its documented response: ${JSON.stringify(result.error?.issues)}`);
      }
      if (list && !["GET /subscriptions"].includes(operation)) assert.ok(reply.data.length, `${operation} returned nothing to check`);
      assert.equal(Boolean(reply.meta), Boolean(entry.paging), `${operation} paging`);
      checked.add(operation);
      return reply.data;
    };
  }

  const guest = client(), customer = client(), admin = client(), agent = client();
  for (const path of ["/health", "/health/live", "/health/ready", "/categories", "/products", "/products/collections", "/plans"]) await guest(`GET ${path}`);
  const kit = await guest("GET /products/:slug", { slug: "palak-paneer" });
  assert.deepEqual(Object.keys(kit.variants[0].ingredients[0]).sort(), ["amount", "name", "unit"], "Internal ingredient IDs stay private.");
  await guest("GET /products/:slug/related", { slug: "palak-paneer" });
  await guest("GET /products/suggestions", { query: { q: "paneer" } });
  await guest("POST /products/:slug/quote", { slug: "palak-paneer" }, {
    variantId: kit.variants[1].id, quantity: 2, addOns: [{ addOnId: "extra-roti", quantity: 1 }], productRevision: kit.revision,
  });
  const choice = { variantId: kit.variants[1].id, quantity: 2, addOns: [] };
  const plainCheck = await guest("POST /products/:slug/availability", { slug: "palak-paneer" }, choice);
  assert.deepEqual([plainCheck.state, plainCheck.reason], ["AVAILABLE", undefined]);
  const short = await guest("POST /products/:slug/availability", { slug: "palak-paneer" }, { ...choice, addOns: [{ addOnId: "extra-roti", quantity: 1 }] });
  assert.deepEqual([short.state, short.reason], ["UNAVAILABLE", "ADD_ONS"]);
  const browserLine = { ref: "line-1", productId: kit.id, variantId: kit.variants[1].id, addOns: [{ addOnId: "extra-roti", quantity: 1 }], quantity: 2 };
  assert.equal((await guest("POST /cart/preview", {}, { items: [{ ...browserLine, addOns: [] }] })).canCheckout, true);
  assert.equal((await guest("GET /cart", {}, undefined, 401)).code, "AUTH_REQUIRED");
  assert.deepEqual(await guest("GET /auth/options"), { google: false, email: true });
  await guest("POST /auth/register", {}, { name: "New", email: "new@example.test", password });
  assert.equal((await guest("POST /auth/register", {}, { name: "New", email: "x@example.test", password, role: "ADMIN" }, 422)).code, "VALIDATION_ERROR");
  await guest("POST /auth/forgot-password", {}, { email: "buyer@example.test" });

  await customer("POST /auth/login", {}, { email: "buyer@example.test", password });
  await admin("POST /auth/login", {}, { email: "admin@example.test", password });
  assert.equal((await agent("POST /auth/login", {}, { email: "agent@example.test", password })).user.role, "DELIVERY_AGENT");
  for (const caller of [customer, agent]) assert.equal((await caller("GET /admin/orders", {}, undefined, 403)).code, "FORBIDDEN");
  await customer("GET /me");
  await customer("GET /auth/me");
  await customer("PATCH /users/me", {}, { name: "Buyer", phone: "+919000000000" });
  await customer("GET /auth/sessions");
  await customer("POST /auth/refresh");

  const [record] = await admin("GET /admin/products", { query: { q: "palak" } });
  const [option] = record.variants;
  const stocked = await admin("GET /admin/products/:id", { id: record.id });
  const saved = await admin("PATCH /admin/products/:id", { id: record.id }, { name: "Palak Paneer Kit (edited)", version: stocked.version });
  assert.equal(saved.recipe.revision, stocked.recipe.revision, "Renaming a product does not change its recipe.");
  await admin("GET /admin/products/:id", { id: record.id });
  await admin("GET /admin/products/:id/preview", { id: record.id });
  let draft = await admin("POST /admin/products", {}, { slug: "test-product", name: "Test product" });
  await admin("GET /admin/products/:id/preview", { id: draft.id });
  assert.equal((await admin("POST /admin/products/:id/publish", { id: draft.id }, { version: draft.version }, 422)).code, "PUBLICATION_BLOCKED");
  draft = await admin("DELETE /admin/products/:id", { id: draft.id }, { version: draft.version });
  await admin("POST /admin/products/:id/unpublish", { id: draft.id }, { version: draft.version });
  await admin("POST /admin/products/:id/publish", { id: saved.id }, { version: saved.version });

  const line = { ingredientId: "", amount: 1, unit: "kg" };
  for (const [name, fields] of [
    ["categories", { sortOrder: 99 }], ["ingredients", { baseUnit: "g", allergenCodes: ["milk"], allergensReviewed: true }],
    ["recipes", { servings: 2, cookMinutes: 10, spiceLevel: 1, ingredients: [line], steps: [{ text: "Cook." }], nutrition: { proteinG: 4 } }], ["add-ons", { priceMinor: 500, ingredients: [line] }],
    ["suppliers", { email: "deliveries@example.test", phone: "+91 90000 00000", ingredientIds: [String(flour._id)], registrationReference: "TEST-ONLY" }],
  ]) {
    const created = await admin(`POST /admin/${name}`, {}, { slug: "test-record", name: "Test", ...fields });
    if (name === "ingredients") line.ingredientId = (await admin("POST /admin/ingredients", {}, { slug: "test-kept", name: "Kept", baseUnit: "g" })).id;
    await admin(`GET /admin/${name}`);
    await admin(`GET /admin/${name}/:id`, { id: created.id });
    const changed = await admin(`PATCH /admin/${name}/:id`, { id: created.id }, { name: "Test 2", version: created.version });
    await admin(`DELETE /admin/${name}/:id`, { id: created.id }, { version: changed.version });
  }
  await admin("POST /admin/categories/reorder", {}, { items: (await admin("GET /admin/categories")).map(({ id, version }) => ({ id, version })) });
  assert.equal((await admin("GET /admin/media/settings")).uploads, false);

  // Inventory
  const key = () => ({ headers: { "Idempotency-Key": randomUUID() } });
  const supplier = await admin("POST /admin/suppliers", {}, { slug: "test-mill", name: "Test mill" });
  const receipt = { ingredientId: String(flour._id), supplierId: supplier.id, lotNumber: "LOT-1", receiptReference: "NOTE-1", quantity: 5, unit: "kg", costMinor: 25_000, manufacturedOn: inDays(-3), expiresOn: inDays(40), storageLocation: "Shelf 1", note: "Contract test" };
  assert.equal((await admin("POST /admin/inventory/batches", {}, receipt, 422)).code, "INVALID_IDEMPOTENCY_KEY");
  let batch = await admin("POST /admin/inventory/batches", key(), receipt);
  assert.deepEqual([batch.received, batch.unit, batch.available, batch.valueMinor], [5000, "g", 5000, 25_000]);
  const spare = await admin("POST /admin/inventory/batches", key(), { ...receipt, lotNumber: "LOT-2", costMinor: undefined });
  batch = await admin("POST /admin/inventory/batches/:id/adjust", { id: batch.id, ...key() }, { version: batch.version, type: "WASTE", wasteReason: "SPOILAGE", quantity: 0.5, unit: "kg", reason: "Test waste" });
  await admin("POST /admin/inventory/batches/:id/status", { id: spare.id, ...key() }, { version: spare.version, status: "QUARANTINED", reason: "Test quarantine" });
  await admin("GET /admin/inventory/batches", { query: { ingredient: String(flour._id), supplier: supplier.id, expiry: "ok", stock: "in", sort: "expiry", q: "lot-" } });
  await admin("PATCH /admin/ingredients/:id", { id: String(flour._id) }, { version: 0, lowStock: 6000, reorder: 8000, expiryWarningDays: 60 });
  const [alert] = await admin("GET /admin/inventory/alerts", { query: { type: "LOW_STOCK" } });
  await admin("POST /admin/inventory/alerts/:id/acknowledge", { id: alert.id }, {});
  assert.equal((await admin("GET /admin/inventory/ingredients", { query: { q: "test flour" } }))[0].level, "LOW");
  assert.equal((await guest("GET /admin/inventory/summary", {}, undefined, 401)).code, "AUTH_REQUIRED");
  for (const caller of [customer, agent]) assert.equal((await caller("GET /admin/inventory/batches", {}, undefined, 403)).code, "FORBIDDEN");

  const startsAt = new Date(Date.now() + 86_400_000), tomorrow = dayOf(startsAt), days = [...weekdays];
  const area = { name: "Test area", postalCodes: ["400001"], city: "Mumbai", stateName: "Maharashtra", baseFeeMinor: 4900, leadTimeMinutes: 0, deliveryDays: days };
  let zone = await admin("POST /admin/delivery-zones", {}, area);
  assert.equal(zone.state, "inactive");
  assert.equal((await guest("GET /delivery/serviceability", { query: { pincode: "400001" } })).status, "NOT_SERVICEABLE");
  zone = await admin("PATCH /admin/delivery-zones/:id", { id: zone.id }, { state: "active", freeDeliveryFromMinor: 100_000, version: zone.version });
  await admin("GET /admin/delivery-zones", { query: { q: "400001" } });
  const window = { zoneId: zone.id, date: tomorrow, startTime: "18:00", endTime: "21:00", cutoffMinutes: 0, capacity: 5 };
  let slot = await admin("POST /admin/delivery-slots", {}, window);
  await admin("GET /admin/delivery-slots");
  slot = await admin("PATCH /admin/delivery-slots/:id", { id: slot.id }, { capacity: 6, version: slot.version });
  const plan = { zoneId: zone.id, from: tomorrow, to: tomorrow, days, windows: [{ startTime: "18:00", endTime: "21:00" }, { startTime: "21:00", endTime: "22:00" }], capacity: 5, cutoffMinutes: 0 };
  assert.deepEqual(await admin("POST /admin/delivery-slots/generate", {}, plan), { created: 1, existing: 1, skipped: 0 });
  assert.deepEqual(await admin("POST /admin/delivery-slots/generate", {}, plan), { created: 0, existing: 2, skipped: 0 });
  const lateSlot = (await admin("GET /admin/delivery-slots")).find(({ startTime }) => startTime === "21:00");
  assert.equal((await admin("DELETE /admin/delivery-slots/:id", { id: lateSlot.id }, { version: lateSlot.version })).phase, "archived");
  assert.equal((await admin("GET /admin/delivery-slots/:id", { id: slot.id })).available, 6);
  const otherArea = await admin("POST /admin/delivery-zones", {}, { ...area, name: "Unused test area" });
  await admin("DELETE /admin/delivery-zones/:id", { id: otherArea.id }, { version: otherArea.version });
  assert.equal((await admin("GET /admin/delivery-zones/:id", { id: otherArea.id })).state, "archived");
  assert.equal((await guest("GET /delivery/serviceability", { query: { pincode: "400001" } })).firstDate, tomorrow);
  const options = await guest("GET /delivery/slots", { query: { pincode: "400001", date: tomorrow } });
  assert.deepEqual(options.slots.map(({ id, state }) => [id, state]), [[slot.id, "AVAILABLE"]]);
  const coupon = await admin("POST /admin/coupons", {}, {
    code: "TEST10", discountType: "percentage", discountBasisPoints: 1000, startsAt: new Date(Date.now() - 1000), expiresAt: startsAt,
  });
  assert.deepEqual([coupon.state, coupon.usage], ["inactive", { used: 0, held: 0, discountMinor: 0 }]);
  await admin("GET /admin/coupons", { query: { q: "test", phase: "inactive" } });
  await admin("PATCH /admin/coupons/:id", { id: coupon.id }, { state: "active", productIds: [record.id], version: coupon.version });
  assert.equal((await admin("GET /admin/coupons/:id", { id: coupon.id })).products[0].id, record.id);
  assert.equal((await admin("POST /admin/coupons/preview", {}, { discountType: "percentage", discountBasisPoints: 1000, sampleMinor: 53700 })).totalMinor, 48330);
  const unused = await admin("POST /admin/coupons", {}, { code: "UNUSED", discountType: "fixed", amountMinor: 100, startsAt: new Date(), expiresAt: startsAt });
  assert.equal((await admin("DELETE /admin/coupons/:id", { id: unused.id }, { version: unused.version })).phase, "archived");

  const address = await customer("POST /users/me/addresses", {}, testAddress());
  const second = await customer("POST /users/me/addresses", {}, testAddress({ label: "OTHER", labelName: "Test office" }));
  await customer("GET /users/me/addresses");
  await customer("GET /users/me/addresses/:id", { id: address.id });
  await customer("PATCH /users/me/addresses/:id", { id: second.id }, { ...testAddress({ label: "WORK", landmark: "Test gate" }), version: second.version });
  await customer("PUT /users/me/addresses/:id/default", { id: address.id });
  await customer("DELETE /users/me/addresses/:id", { id: second.id });
  const wished = { productId: record.id };
  await customer("PUT /wishlist/items/:productId", wished);
  await customer("GET /wishlist");
  assert.deepEqual((await customer("GET /wishlist/ids")).productIds, [record.id]);
  await customer("DELETE /wishlist/items/:productId", wished);
  await customer("PUT /wishlist/items/:productId", wished);
  await customer("POST /wishlist/items/:productId/move", wished, { variantId: option.id, addOns: [{ addOnId: "extra-roti", quantity: 1 }], quantity: 1 });
  let cart = await customer("POST /cart/items", key(), { productId: record.id, variantId: option.id });
  cart = await customer("PATCH /cart/items/:lineId", { lineId: cart.items[1].id }, { quantity: 2, version: cart.version });
  const merged = await customer("POST /cart/merge", key(), { items: [{ ...browserLine, addOns: [], quantity: 1 }] });
  assert.equal(merged.results[0].result, "accepted");
  cart = await customer("POST /cart/items/:lineId/save", { lineId: merged.cart.items.at(-1).id }, { version: merged.cart.version });
  assert.ok((await customer("GET /wishlist"))[0].selection.available);
  cart = await customer("POST /cart/coupon", {}, { code: "TEST10", version: cart.version });
  cart = await customer("DELETE /cart/coupon", {}, { version: cart.version });
  cart = await customer("POST /cart/coupon", {}, { code: "TEST10", version: cart.version });
  const wanted = { addressId: address.id, slotId: slot.id, version: cart.version };
  const quote = await customer("POST /checkout/quote", {}, wanted);
  assert.equal(await customer("GET /checkout/sessions/current"), null);
  const first = await customer("POST /checkout/sessions", key(), { ...wanted, fingerprint: quote.fingerprint });
  assert.equal((await customer("GET /cart")).checkout.id, first.id);
  assert.equal((await customer("POST /checkout/sessions/:id/cancel", { id: first.id })).status, "CANCELLED");
  const session = await customer("POST /checkout/sessions", key(), { ...wanted, fingerprint: quote.fingerprint });
  assert.equal((await customer("GET /checkout/sessions/current")).id, session.id);
  const placing = (held) => ({ checkoutSessionId: held.id, paymentMethod: "cod", fingerprint: held.fingerprint });
  const { orderNumber: number } = await customer("POST /orders", key(), placing(session));
  assert.equal((await customer("GET /checkout/sessions/:id", { id: session.id })).orderNumber, number);
  for (const path of ["", "/:number", "/:number/timeline", "/:number/tracking", "/:number/receipt"]) await customer(`GET /orders${path}`, { number });
  await customer("GET /subscriptions");
  await admin("GET /admin/orders");
  let order = await admin("GET /admin/orders/:number", { number });
  const [held] = await admin("GET /admin/inventory/reservations", { query: { state: "COMMITTED", batch: batch.id } });
  assert.equal(held.orderNumber, number);
  const used = await admin("GET /admin/inventory/batches/:id", { id: batch.id });
  assert.equal(used.affected[0].orderNumber, number);
  const third = await admin("POST /admin/inventory/batches", key(), { ...receipt, lotNumber: "LOT-3" });
  await admin("POST /admin/inventory/batches/:id/status", { id: batch.id, ...key() }, { version: used.version, status: "RECALLED", reason: "Test recall" });
  assert.equal((await admin("GET /admin/inventory/reservations", { query: { attention: "true" } }))[0].needsAttention, true);
  const moved = await admin("POST /admin/inventory/reservations/:id/reallocate", { id: held.id, ...key() }, {});
  assert.ok(moved.allocations.some(({ batch: { id } }) => id === third.id) && !moved.needsAttention);
  assert.equal((await admin("GET /admin/inventory/reservations/:id", { id: held.id })).state, "COMMITTED");
  // The recall stopped the order. Other stock is there now, so it can continue.
  order = await admin("GET /admin/orders/:number", { number });
  assert.deepEqual([order.status, order.exception.code, order.actions.includes("resume")], ["fulfillment_exception", "BATCH_BLOCKED", true]);
  order = await admin("POST /admin/orders/:number/resolve-exception", { number, ...key() }, { version: order.version, action: "resume", reason: "Other batch" });
  const step = async (status, extra) => { order = await admin("POST /admin/orders/:number/transition", { number, ...key() }, { status, version: order.version, ...extra }); };
  await step("preparing");
  order = await admin("POST /admin/orders/:number/issue-inventory", { number, ...key() }, { version: order.version });
  await step("packed", { packingConfirmed: true });
  await step("out_for_delivery");
  await step("delivered");
  await admin("GET /admin/inventory/movements", { query: { reservation: held.id, from: inDays(0), to: inDays(0) } });
  await admin("GET /admin/inventory/operators");
  assert.equal((await admin("GET /admin/inventory/summary")).batches.recalled, 1);
  const stockCheck = await admin("GET /admin/inventory/check");
  assert.deepEqual([stockCheck.ok, stockCheck.errors], [true, []]);
  await admin("POST /admin/orders/:number/cod-collection", { number, ...key() }, { amountMinor: order.pricing.totalMinor });
  const review = await customer("POST /products/:slug/reviews", { slug: "palak-paneer" }, { orderNumber: number, orderItemId: order.items[0]._id, rating: 5, body: "Test review" });
  await admin("GET /admin/reviews");
  await admin("PATCH /admin/reviews/:id", { id: review.id }, { status: "published" });
  await guest("GET /products/:slug/reviews", { slug: "palak-paneer" });
  await customer("POST /orders/:number/reorder", { number, ...key() }, {});
  // Two more orders from the same cart: one the customer cancels, one the shop cancels.
  const another = async () => {
    const { version } = await customer("GET /cart"), choice = { addressId: address.id, slotId: slot.id, version };
    const { fingerprint } = await customer("POST /checkout/quote", {}, choice);
    const held = await customer("POST /checkout/sessions", key(), { ...choice, fingerprint });
    return (await customer("POST /orders", key(), placing(held))).orderNumber;
  };
  const own = await another();
  assert.equal((await customer("POST /orders/:number/cancel", { number: own }, { version: (await customer("GET /orders/:number", { number: own })).version })).status, "cancelled");
  await customer("POST /orders/:number/reorder", { number: own, ...key() }, {});
  const shops = await another();
  await admin("POST /admin/orders/:number/cancel", { number: shops, ...key() }, { version: (await admin("GET /admin/orders/:number", { number: shops })).version, reason: "Kitchen closed" });
  await customer("POST /orders/:number/reorder", { number: shops, ...key() }, {});
  cart = await customer("GET /cart");
  cart = await customer("DELETE /cart/items/:lineId", { lineId: cart.items[0].id }, { version: cart.version });
  await customer("DELETE /cart", {}, { version: cart.version });
  await admin("GET /admin/overview");
  await customer("POST /auth/logout");

  // Account actions that end the session they use.
  const signIn = async () => { const device = client(); await device("POST /auth/login", {}, { email: "agent@example.test", password }); return device; };
  const [here, there] = [await signIn(), await signIn()];
  const [other] = (await here("GET /auth/sessions")).filter(({ current }) => !current);
  await here("DELETE /auth/sessions/:sessionId", { sessionId: other.id });
  assert.equal((await there("GET /auth/me", {}, undefined, 401)).code, "AUTH_REQUIRED");
  await here("POST /auth/logout-all");
  await (await signIn())("POST /auth/change-password", {}, { currentPassword: password, password: "a different contract phrase" });
  await guest("POST /auth/resend-verification", {}, { email: "new@example.test" });
  assert.equal((await guest("POST /auth/verify-email", {}, { token: "x".repeat(43) }, 422)).code, "INVALID_LINK");
  assert.equal((await guest("GET /auth/google", {}, undefined, 503)).code, "GOOGLE_UNAVAILABLE");
  assert.equal((await models.User.findById(buyer.id).lean()).passwordHash, undefined);

  const unchecked = operations.map(({ method, path }) => `${method.toUpperCase()} ${path}`).filter((operation) => !checked.has(operation));
  t.diagnostic(`Checked ${checked.size} of ${operations.length} documented operations. Not covered here: ${unchecked.join(", ")}`);
});
