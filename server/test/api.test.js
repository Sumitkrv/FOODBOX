import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";

async function runApi(t, options = {}, dependencies = {}) {
  const config = parseEnv({ NODE_ENV: "test", LOG_LEVEL: "silent", ...options });
  const server = createApp(config, dependencies).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return (path, init) => fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, init);
}

test("liveness is available while readiness and catalog report missing MongoDB", async (t) => {
  const request = await runApi(t);
  const live = await request("/health/live");
  assert.equal(live.status, 200);
  assert.equal(live.headers.get("x-content-type-options"), "nosniff");
  assert.equal(live.headers.get("cache-control"), "no-store");
  assert.equal(live.headers.get("x-powered-by"), null);
  const payload = await live.json();
  assert.deepEqual(payload.data, { status: "alive" });
  assert.equal(payload.requestId, live.headers.get("x-request-id"));

  for (const path of ["/health/ready", "/products"]) {
    const response = await request(path);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "DATABASE_UNAVAILABLE");
  }
});

test("catalog inputs are typed, strict, and bounded", async (t) => {
  let receivedQuery;
  const request = await runApi(t, {}, {
    databaseConnected: () => true,
    catalogService: {
      listProducts(query) {
        receivedQuery = query;
        return { data: [{ slug: "family-feast" }], meta: { total: 1 } };
      },
    },
  });
  const response = await request("/products?category=family&spice=2&spice=3&diet=egg&featured=false&limit=4");
  assert.equal(response.status, 200);
  assert.deepEqual(receivedQuery, { category: ["family"], spice: [2, 3], diet: ["egg"], featured: false, page: 1, limit: 4 });
  assert.deepEqual((await response.json()).meta, { total: 1 });
  for (const path of ["/products?limit=49", "/products?featured=1", "/products?limit=2&limit=5", "/products?unknown=x", "/products?q[$ne]=x",
    "/products?minPriceMinor=5&maxPriceMinor=4", "/products?sort=facts.name", "/products?page=0", "/products?spice=9", "/products?excludeAllergen=nuts",
    `/products?${"category=a&".repeat(21)}`, `/products?q=${"a".repeat(81)}`, "/products/suggestions?q=a", "/products/suggestions", "/products/Not-A-Slug"]) {
    const invalid = await request(path);
    assert.equal(invalid.status, 422);
    assert.equal((await invalid.json()).error.code, "VALIDATION_ERROR");
  }
});

test("browser CORS permits configured origins and blocks other origins", async (t) => {
  const origin = "https://app.example.test";
  const request = await runApi(t, { CORS_ORIGINS: origin });
  const accepted = await request("/health/live", { headers: { Origin: origin } });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get("access-control-allow-origin"), origin);
  const rejected = await request("/health/live", { headers: { Origin: "https://other.example.test" } });
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get("access-control-allow-origin"), null);
  assert.equal((await rejected.json()).error.code, "ORIGIN_FORBIDDEN");
});

test("unknown routes, malformed JSON and oversized JSON return structured errors", async (t) => {
  const request = await runApi(t);
  const missing = await request("/missing");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "NOT_FOUND");

  for (const [body, status, code] of [
    ["{invalid-json", 400, "INVALID_JSON"],
    [JSON.stringify({ text: "a".repeat(33_000) }), 413, "PAYLOAD_TOO_LARGE"],
  ]) {
    const response = await request("/missing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  }
});

test("API rate limit includes retry metadata and leaves health probes accessible", async (t) => {
  const request = await runApi(t, { RATE_LIMIT_MAX: "1" });
  assert.equal((await request("/missing")).status, 404);
  const limited = await request("/missing");
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
  assert.equal((await limited.json()).error.code, "RATE_LIMITED");
  assert.equal((await request("/health/live")).status, 200);
});

test("centralized errors keep database exception details private", async (t) => {
  const request = await runApi(t, {}, {
    databaseConnected: () => true,
    catalogService: {
      listCategories() {
        throw new Error("internal service metadata");
      },
    },
  });
  const response = await request("/categories");
  assert.equal(response.status, 500);
  const result = await response.json();
  assert.equal(result.error.code, "INTERNAL_ERROR");
  assert.ok(!JSON.stringify(result).includes("internal service metadata"));
});

test("signed-out session probes do not use up sign-in attempts", async (t) => {
  const origin = "https://app.example.test";
  const request = await runApi(t, {
    AUTH_SECRET: Buffer.alloc(32, 7).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "500",
  }, { databaseConnected: () => true });
  const post = (path) => request(path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
  for (let count = 0; count < 65; count += 1) {
    const probe = await post("/auth/refresh");
    assert.equal(probe.status, 401);
    assert.equal((await probe.json()).error.code, "AUTH_REQUIRED");
  }
  assert.equal((await post("/auth/login")).status, 403, "Login reaches its CSRF check instead of the limiter.");
});
