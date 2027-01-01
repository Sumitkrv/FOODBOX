import assert from "node:assert/strict";
import { test } from "node:test";

function response(status, fields) {
  return new Response(JSON.stringify({ success: status === 200, ...fields }), { status });
}

test("concurrent frontend 401 responses share one refresh, using credentials and CSRF", async (t) => {
  const { privateGet } = await import("../../src/lib/auth-client.js?shared-refresh");
  const calls = [];
  let refreshed = false;
  t.mock.method(globalThis, "fetch", (path, options) => {
    calls.push(path);
    assert.equal(options.credentials, "include");
    if (path.endsWith("/csrf")) return response(200, { data: { csrfToken: "csrf-fixture" } });
    if (path.endsWith("/refresh")) {
      assert.equal(options.headers["X-CSRF-Token"], "csrf-fixture");
      assert.equal(options.method, "POST");
      assert.equal(options.keepalive, true, "The new cookies must arrive even when the page is left.");
      refreshed = true;
      return response(200, { data: { user: { id: "current" } } });
    }
    return refreshed
      ? response(200, { data: ["owned records"] })
      : response(401, { error: { code: "AUTH_REQUIRED" } });
  });
  assert.deepEqual(await Promise.all([privateGet("/orders"), privateGet("/users/me/addresses")]), [["owned records"], ["owned records"]]);
  assert.equal(calls.filter((path) => path.endsWith("/refresh")).length, 1);
  assert.equal(calls.filter((path) => path.endsWith("/orders")).length, 2);
});

test("frontend retries a protected request once and marks a failed session signed out", async (t) => {
  const { onSessionLost, privateGet } = await import("../../src/lib/auth-client.js?bounded-refresh");
  let attempts = 0;
  let lost = 0;
  onSessionLost(() => { lost += 1; });
  t.mock.method(globalThis, "fetch", (path) => {
    if (path.endsWith("/csrf")) return response(200, { data: { csrfToken: "csrf-fixture" } });
    if (path.endsWith("/refresh")) return response(200, { data: { user: { id: "current" } } });
    if (path.endsWith("/orders")) attempts += 1;
    return response(401, { error: { code: "AUTH_REQUIRED" } });
  });
  await assert.rejects(privateGet("/orders"), { status: 401 });
  assert.equal(attempts, 2);
  assert.equal(lost, 1);
});

test("a refresh that another tab won is read again, once, without signing out", async (t) => {
  const { onSessionLost, privateGet } = await import("../../src/lib/auth-client.js?rotated-refresh");
  let lost = 0, refreshes = 0;
  onSessionLost(() => { lost += 1; });
  t.mock.method(globalThis, "fetch", (path) => {
    if (path.endsWith("/csrf")) return response(200, { data: { csrfToken: "csrf-fixture" } });
    if (path.endsWith("/refresh")) {
      refreshes += 1;
      return response(409, { error: { code: "SESSION_ROTATED" } });
    }
    return refreshes ? response(200, { data: { user: { id: "current" } } }) : response(401, { error: { code: "AUTH_REQUIRED" } });
  });
  assert.deepEqual(await privateGet("/auth/me"), { user: { id: "current" } });
  assert.deepEqual([lost, refreshes], [0, 1]);
});

test("a refusal is not treated as an expired session", async (t) => {
  const { onSessionLost, privateWrite } = await import("../../src/lib/auth-client.js?forbidden");
  const calls = [];
  onSessionLost(() => assert.fail("The session is still valid."));
  t.mock.method(globalThis, "fetch", (path) => {
    calls.push(path);
    if (path.endsWith("/csrf")) return response(200, { data: { csrfToken: "csrf-fixture" } });
    return response(403, { error: { code: "FORBIDDEN" } });
  });
  await assert.rejects(privateWrite("/admin/coupons", "POST", {}), { code: "FORBIDDEN" });
  assert.equal(calls.filter((path) => path.endsWith("/coupons")).length, 1);
  assert.ok(!calls.some((path) => path.endsWith("/refresh")));
});
