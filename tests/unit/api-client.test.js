import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { api } from "../../src/lib/api-client.js";
import { getApiHealth } from "../../src/lib/health.js";

// Node has no page origin, so relative addresses are sent to a local server.
async function serve(t, handler) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const { fetch } = globalThis;
  t.mock.method(globalThis, "fetch", (path, options) => fetch(base + path, options));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return server;
}
const reply = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body)); };

test("requests use the versioned base path and return the data", async (t) => {
  let seen;
  await serve(t, (req, res) => { seen = req.url; reply(res, 200, { success: true, data: { status: "ok" }, requestId: "1" }); });
  assert.deepEqual(await getApiHealth(), { status: "ok" });
  assert.equal(seen, "/api/v1/health");
});

test("API errors keep their code, field details, and request ID", async (t) => {
  await serve(t, (req, res) => reply(res, 422, {
    success: false, requestId: "abc", error: { code: "VALIDATION_ERROR", message: "Check the request.", details: [{ field: "body.name" }] },
  }));
  await assert.rejects(api("/addresses", { method: "POST", body: {} }), {
    name: "ApiError", status: 422, code: "VALIDATION_ERROR", requestId: "abc", details: [{ field: "body.name" }],
  });
});

test("a web page in place of JSON is reported as an error", async (t) => {
  await serve(t, (req, res) => res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>"));
  await assert.rejects(api("/categories"), { name: "ApiError", status: 200 });
});

test("slow, cancelled, and unreachable requests are told apart", async (t) => {
  const server = await serve(t, () => {});
  await assert.rejects(api("/health", { timeoutMs: 50 }), { code: "TIMEOUT", status: 0 });
  const controller = new AbortController();
  const cancelled = api("/health", { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
  await assert.rejects(api("/health"), { code: "CONNECTION_ERROR", status: 0 });
});

test("idempotent GET retries once on transient 502/503/504, while mutations never auto-retry", async (t) => {
  let getCalls = 0;
  let postCalls = 0;
  await serve(t, (req, res) => {
    if (req.url === "/api/v1/flaky") {
      getCalls += 1;
      if (getCalls === 1) return reply(res, 503, { success: false, error: { code: "UNAVAILABLE", message: "Waking up" } });
      return reply(res, 200, { success: true, data: { recovered: true }, requestId: "2" });
    }
    if (req.url === "/api/v1/orders") {
      postCalls += 1;
      return reply(res, 503, { success: false, error: { code: "UNAVAILABLE", message: "Busy" } });
    }
    reply(res, 422, { success: false, error: { code: "VALIDATION_ERROR", message: "Invalid" } });
  });

  assert.deepEqual(await api("/flaky", { retryDelayMs: 5 }), { recovered: true });
  assert.equal(getCalls, 2);

  await assert.rejects(api("/orders", { method: "POST", body: {}, retryDelayMs: 5 }), { status: 503 });
  assert.equal(postCalls, 1, "Non-idempotent POST must never auto-retry.");

  await assert.rejects(api("/bad", { retryDelayMs: 5 }), { status: 422 });
});
