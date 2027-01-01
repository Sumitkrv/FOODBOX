import assert from "node:assert/strict";
import { test } from "node:test";
import { operations } from "../src/docs/operations.js";
import { requireRole } from "../src/middleware/auth.js";
import { migrateAccounts } from "../src/services/account-migration.js";
import { provisionStaff } from "../src/services/account-provisioning.js";
import { createPasswords } from "../src/services/passwords.js";
import { browser, needsMongo, password, startApi } from "../test-support/api.js";

const sampleValues = { ":slug": "sample-kit", ":number": "FB-20260101-ABCDEF", ":sku": "KIT-SAMPLE-2" };
const call = (client, { method, path }) => {
  const address = path.replace(/:\w+/g, (name) => sampleValues[name] ?? "a".repeat(24));
  return method === "get" ? client.request(address) : client.send(method.toUpperCase(), address, {});
};

test("roles and ownership against MongoDB", needsMongo, async (t) => {
  const api = await startApi(t, "roles");
  const { base, models } = api;
  await api.account("customer@example.test");
  await api.account("agent@example.test", { role: "DELIVERY_AGENT" });
  const adminAccount = await api.account("admin@example.test", { role: "ADMIN" });
  const [customer, agent, admin] = await Promise.all(["customer", "agent", "admin"].map((name) => api.login(`${name}@example.test`)));

  // These two lists come from the API reference, so a new route is covered as soon as it is documented.
  await t.test("every private route refuses anonymous visitors", async () => {
    const guest = browser(base);
    const privateRoutes = operations.filter(({ access }) => ["signed-in", "admin"].includes(access));
    assert.ok(privateRoutes.length > 40);
    for (const operation of privateRoutes) {
      const { status, error } = await call(guest, operation);
      assert.deepEqual([status, error?.code], [401, "AUTH_REQUIRED"], `${operation.method} ${operation.path}`);
    }
  });

  await t.test("every admin route refuses customers and delivery agents", async () => {
    const adminRoutes = operations.filter(({ access }) => access === "admin");
    for (const operation of adminRoutes) {
      assert.ok(operation.path.startsWith("/admin"), operation.path);
      for (const client of [customer, agent]) {
        const { status, error } = await call(client, operation);
        assert.deepEqual([status, error?.code], [403, "FORBIDDEN"], `${operation.method} ${operation.path}`);
      }
    }
    assert.equal((await customer.request("/admin/anything-else")).status, 403, "Unknown admin paths are closed as well.");
    assert.ok(await models.SecurityEvent.countDocuments({ type: "ACCESS_DENIED" }) >= adminRoutes.length * 2);
    assert.equal((await admin.request("/admin/overview")).status, 200);
  });

  await t.test("a role sent by the client is ignored, and a changed role applies at once", async () => {
    assert.equal((await customer.request("/admin/overview?role=ADMIN", { headers: { "X-Role": "ADMIN", Authorization: "Bearer ADMIN" } })).status, 403);
    await models.User.collection.updateOne({ _id: adminAccount._id }, { $set: { role: "CUSTOMER" } });
    assert.equal((await admin.request("/admin/overview")).status, 403, "The session was opened as an admin.");
    await models.User.collection.updateOne({ _id: adminAccount._id }, { $set: { role: "ADMIN" } });
    assert.equal((await admin.request("/admin/overview")).status, 200);
    await models.User.updateOne({ _id: adminAccount._id }, { $set: { status: "SUSPENDED" } });
    assert.equal((await admin.request("/admin/overview")).status, 401);
    assert.throws(() => requireRole(), /at least one/);
    assert.throws(() => requireRole("OWNER"), /known role/);
  });

  await t.test("staff accounts are created on request and existing accounts are never changed", async () => {
    const passwords = createPasswords(api.config);
    const events = [];
    const tools = { passwords, record: async (type, event) => { events.push([type, event.detail]); } };
    const details = { role: "DELIVERY_AGENT", name: "New Agent", email: "New-Agent@example.test", password };
    await assert.rejects(provisionStaff({ ...details, role: "CUSTOMER" }, tools), /Choose a role/);
    await assert.rejects(provisionStaff({ ...details, password: "short" }, tools), /password/);
    await assert.rejects(provisionStaff({ ...details, password: "newagentnewagent1" }, tools), /easy to guess/);
    const created = await provisionStaff(details, tools);
    assert.deepEqual([created.role, created.status, created.email], ["DELIVERY_AGENT", "ACTIVE", "new-agent@example.test"]);
    assert.equal((await api.login("new-agent@example.test")).user.role, "DELIVERY_AGENT");
    for (const email of ["new-agent@example.test", "customer@example.test"]) {
      await assert.rejects(provisionStaff({ ...details, role: "ADMIN", email }, tools), /existing account/);
    }
    assert.equal((await models.User.findOne({ email: "customer@example.test" })).role, "CUSTOMER");
    assert.deepEqual(events, [["ACCOUNT_PROVISIONED", "DELIVERY_AGENT"]]);
  });

  await t.test("accounts saved before Phase 3 are upgraded once, after a preview", async () => {
    const old = (email, fields) => ({ name: "Old", email, role: "CUSTOMER", passwordHash: "$2b$10$old", createdAt: new Date("2026-01-01"), ...fields });
    await models.User.collection.insertMany([
      old("old-active@example.test", { status: "active", emailVerifiedAt: new Date() }), old("old-pending@example.test", { status: "active" }),
      old("old-suspended@example.test", { status: "suspended", emailVerifiedAt: new Date() }), old("old-closed@example.test", { status: "closed" }),
    ]);
    const counts = async (options) => (await migrateAccounts(options)).map(({ count }) => count);
    assert.deepEqual(await counts(), [1, 1, 1, 1, 4]);
    assert.equal(await models.User.collection.countDocuments({ status: "active" }), 2, "A preview changes nothing.");
    assert.deepEqual(await counts({ apply: true }), [1, 1, 1, 1, 4]);
    assert.deepEqual(await counts({ apply: true }), [0, 0, 0, 0, 0]);
    const states = Object.fromEntries((await models.User.find({ name: "Old" })).map(({ email, status }) => [email.split("@")[0], status]));
    assert.deepEqual(states, { "old-active": "ACTIVE", "old-pending": "PENDING_VERIFICATION", "old-suspended": "SUSPENDED", "old-closed": "DEACTIVATED" });
  });
});
