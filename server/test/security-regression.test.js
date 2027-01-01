import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import express from "express";
import { Types } from "mongoose";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import { effectivePermissions, requirePermission } from "../src/middleware/staff-auth.js";
import { AuditEvent, auditActions, auditResources } from "../src/models/audit-event.js";
import { validatePushEndpoint } from "../src/services/notifications.js";
import { createRazorpayProvider, hmacHex } from "../src/services/razorpay-provider.js";

const origin = "https://app.example.test";
const baseEnv = {
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  AUTH_SECRET: Buffer.alloc(32, 9).toString("base64url"),
  APP_ORIGIN: origin,
  RATE_LIMIT_MAX: "1000",
};

async function runApi(t, options = {}, dependencies = {}) {
  const config = { ...parseEnv({ ...baseEnv, ...options.env }), ...options.config };
  const server = createApp(config, dependencies).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
}

test("SEC-17-01: legacy /admin/reviews is guarded by reviews.moderate, not catalogue permissions", async () => {
  const privateSrc = readFileSync(new URL("../src/routes/private.js", import.meta.url), "utf8");
  const catalogLine = privateSrc.match(/admin\.use\(\[[^\]]+\],\s*catalogueGuard\);/)?.[0] ?? "";
  assert.ok(catalogLine, "catalogueGuard mount must exist");
  assert.doesNotMatch(catalogLine, /"\/reviews"/);
  assert.match(privateSrc, /admin\.use\("\/reviews",\s*requirePermission\("reviews\.moderate"\)\);/);

  const adminCatalogSrc = readFileSync(new URL("../src/routes/admin-catalog.js", import.meta.url), "utf8");
  assert.match(adminCatalogSrc, /moderateReview\(res\.locals\.params\.id,\s*res\.locals\.body\.status,\s*\{\s*actor:\s*req\.auth\.user\.id/);

  // Runtime permission enforcement: CATALOGUE_INVENTORY_MANAGER lacks reviews.moderate.
  const catalogueAccess = effectivePermissions({ profile: "CATALOGUE_INVENTORY_MANAGER", active: true, permissions: [] }, true);
  assert.equal(catalogueAccess.permissions.includes("reviews.moderate"), false);
  const req = { auth: { user: { id: new Types.ObjectId().toString() } }, staff: catalogueAccess };
  let deniedError;
  await requirePermission("reviews.moderate")(req, {}, (err) => { deniedError = err; }).catch((err) => { deniedError = err; });
  assert.equal(deniedError?.status, 403);
  assert.equal(deniedError?.code, "FORBIDDEN");

  const ownerAccess = effectivePermissions({ profile: "OWNER", active: true, permissions: [] }, true);
  let passed = false;
  await requirePermission("reviews.moderate")({ ...req, staff: ownerAccess }, {}, (err) => {
    assert.equal(err, undefined);
    passed = true;
  });
  assert.equal(passed, true);
});

test("SEC-17-02: AuditEvent validates every Phase 13-15 resourceType and action literal", async () => {
  const samples = [
    ["CASH_HANDOVER", "RECORDED"],
    ["CASH_HANDOVER", "RECONCILED"],
    ["CASH_HANDOVER", "DISPUTED"],
    ["DELIVERY_ASSIGNMENT", "ASSIGNED"],
    ["DELIVERY_ASSIGNMENT", "REASSIGNED"],
    ["ORDER", "DELIVERY_EXCEPTION_REATTEMPT"],
    ["ORDER", "DELIVERY_EXCEPTION_RETURN_PACKAGE"],
    ["ORDER", "DELIVERY_EXCEPTION_CANCEL"],
    ["PAYMENT", "COLLECTED_BY_AGENT"],
    ["REVIEW", "MODERATED"],
    ["REVIEW", "REPLIED"],
  ];
  for (const [resourceType, action] of samples) {
    assert.ok(auditResources.includes(resourceType), `Missing auditResources entry: ${resourceType}`);
    assert.ok(auditActions.includes(action), `Missing auditActions entry: ${action}`);
    const doc = new AuditEvent({
      type: `${resourceType}_${action}`,
      actor: new Types.ObjectId(),
      resourceType,
      resource: new Types.ObjectId(),
      label: "regression-check",
    });
    await doc.validate();
  }

  // Static check across all service files for literal recordAudit calls.
  const serviceDir = new URL("../src/services", import.meta.url);
  for (const file of readdirSync(serviceDir).filter((name) => name.endsWith(".js"))) {
    const src = readFileSync(new URL(`../src/services/${file}`, import.meta.url), "utf8");
    for (const match of src.matchAll(/resourceType:\s*"([A-Z_]+)"[^}\n]*action:\s*"([A-Z_]+)"/g)) {
      const [, resourceType, action] = match;
      assert.ok(auditResources.includes(resourceType), `${file}: invalid audit resourceType ${resourceType}`);
      assert.ok(auditActions.includes(action), `${file}: invalid audit action ${action}`);
    }
  }
});

test("SEC-17-03: delivery completion does not bypass proof-of-delivery code via exceptionNote", () => {
  const src = readFileSync(new URL("../src/services/delivery-agent.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /proofCodeEnabled\s*&&\s*!exceptionNote/);
  assert.match(src, /if\s*\(config\.deliveryOps\?\.proofCodeEnabled\)\s*\{\s*await verifyAndConsumeProofCode\(/);
});

test("SEC-17-04: jsonOnly allows binary image uploads on support ticket attachments only", async (t) => {
  const request = await runApi(t, {}, { databaseConnected: () => true });
  const fakeTicketId = "64b7f8c2e1b2c3d4e5f60708";
  const imageBytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00]);

  const attachRes = await request(`/api/v1/support/tickets/${fakeTicketId}/attachments`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "image/webp" },
    body: imageBytes,
  });
  assert.equal(attachRes.status, 401, "Must pass jsonOnly and reach authentication");
  assert.equal((await attachRes.json()).error.code, "AUTH_REQUIRED");

  const mediaRes = await request("/api/v1/admin/media", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "image/png" },
    body: imageBytes,
  });
  assert.equal(mediaRes.status, 401);

  const loginRes = await request("/api/v1/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "image/webp" },
    body: imageBytes,
  });
  assert.equal(loginRes.status, 415);
  assert.equal((await loginRes.json()).error.code, "UNSUPPORTED_MEDIA_TYPE");

  const msgRes = await request(`/api/v1/support/tickets/${fakeTicketId}/messages`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "image/webp" },
    body: imageBytes,
  });
  assert.equal(msgRes.status, 415);
});

test("SEC-17-05: AuthProvider clears TanStack Query cache on session loss and account switches", () => {
  const src = readFileSync(new URL("../../src/context/AuthProvider.jsx", import.meta.url), "utf8");
  assert.match(src, /import\s+\{\s*queryClient\s*\}\s+from\s+"@\/lib\/query-client"/);
  const clears = src.match(/queryClient\.clear\(\)/g) ?? [];
  assert.ok(clears.length >= 2, "Expected queryClient.clear() in both apply() and onSessionLost()");
});

test("SEC-17-06: vercel.json and API responses enforce defense-in-depth HTTP security headers", async (t) => {
  const vercel = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
  const headerList = vercel.headers.find((entry) => entry.source === "/(.*)")?.headers ?? [];
  const headers = Object.fromEntries(headerList.map((h) => [h.key.toLowerCase(), h.value]));
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.match(headers["permissions-policy"] ?? "", /camera=\(\)/);
  assert.match(headers["permissions-policy"] ?? "", /microphone=\(\)/);
  assert.match(headers["strict-transport-security"] ?? "", /max-age=31536000/);
  assert.match(headers["content-security-policy"] ?? "", /frame-ancestors 'none'/);
  assert.match(headers["content-security-policy"] ?? "", /object-src 'none'/);
  assert.match(headers["content-security-policy"] ?? "", /base-uri 'self'/);

  // Verify same-origin /api/:path* proxy precedes SPA fallback and prevents caching.
  const apiIndex = vercel.rewrites.findIndex((r) => r.source === "/api/:path*");
  const spaIndex = vercel.rewrites.findIndex((r) => r.source === "/((?!api/).*)");
  assert.ok(apiIndex >= 0 && spaIndex > apiIndex, "API proxy rewrite must precede SPA fallback");
  assert.equal(vercel.rewrites[apiIndex].destination, "https://foodbox-api-34xq.onrender.com/api/:path*");
  const apiHeaders = vercel.headers.find((entry) => entry.source === "/api/(.*)")?.headers ?? [];
  assert.ok(apiHeaders.some((h) => h.key.toLowerCase() === "cache-control" && h.value === "no-store"));

  const prodRequest = await runApi(t, { config: { environment: "production" } });
  const res = await prodRequest("/api/v1/health/live");
  assert.equal(res.headers.get("x-powered-by"), null);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.ok(res.headers.get("strict-transport-security"), "Production API must emit HSTS");
});

test("SEC-17-08: validatePushEndpoint blocks HTTP, localhost, private IPv4, bracketed IPv6, and IPv4-mapped IPv6 SSRF", () => {
  const blocked = [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://localhost/push",
    "https://sub.localhost/push",
    "https://127.0.0.1/push",
    "https://10.0.0.1/push",
    "https://172.16.0.5/push",
    "https://192.168.1.10/push",
    "https://169.254.169.254/latest/meta-data/",
    "https://metadata.google.internal/computeMetadata/v1/",
    "https://printer.local/push",
    "https://[::1]/push",
    "https://[::]/push",
    "https://[fe80::1]/push",
    "https://[fc00::1]/push",
    "https://[fd12:3456::1]/push",
    "https://[::ffff:127.0.0.1]/push",
    "https://[::ffff:7f00:1]/push",
    "https://[::ffff:169.254.169.254]/push",
    "not-a-url",
  ];
  for (const url of blocked) {
    assert.throws(() => validatePushEndpoint(url), { code: "UNSAFE_PUSH_ENDPOINT" }, `Expected block for ${url}`);
  }
  assert.equal(validatePushEndpoint("https://fcm.googleapis.com/fcm/send/token-123"), "https://fcm.googleapis.com/fcm/send/token-123");
});

test("CORS, JSON parsing, size limits, anonymous access, and Razorpay signature verification enforce fail-closed behavior", async (t) => {
  const request = await runApi(t, {}, { databaseConnected: () => true });

  // Untrusted origin blocked; trusted origin permitted.
  const badOrigin = await request("/api/v1/health/live", { headers: { Origin: "https://evil.example.test" } });
  assert.equal(badOrigin.status, 403);
  assert.equal((await badOrigin.json()).error.code, "ORIGIN_FORBIDDEN");
  const goodOrigin = await request("/api/v1/health/live", { headers: { Origin: origin } });
  assert.equal(goodOrigin.status, 200);
  assert.equal(goodOrigin.headers.get("access-control-allow-origin"), origin);
  assert.equal(goodOrigin.headers.get("access-control-allow-credentials"), "true");

  // Malformed JSON and oversized payload return clean sanitized errors.
  const badJson = await request("/api/v1/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{not-json",
  });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error.code, "INVALID_JSON");

  const hugeBody = await request("/api/v1/auth/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "a@example.test", password: "x".repeat(40_000) }),
  });
  assert.equal(hugeBody.status, 413);
  assert.equal((await hugeBody.json()).error.code, "PAYLOAD_TOO_LARGE");

  // Protected routes fail closed without a session.
  for (const path of [
    "/api/v1/me",
    "/api/v1/users/me/dashboard",
    "/api/v1/admin",
    "/api/v1/admin/staff",
    "/api/v1/admin/reviews",
    "/api/v1/delivery-agent/me",
    "/api/v1/support/tickets",
  ]) {
    const res = await request(path);
    assert.equal(res.status, 401, `Expected 401 on ${path}`);
  }

  // Webhook refuses unconfigured provider and invalid HMAC signatures.
  const unconfigured = await request("/api/v1/payments/razorpay/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(unconfigured.status, 503);

  const secret = "synthetic_webhook_secret_only_for_tests";
  const keySecret = "synthetic_key_secret_only_for_tests";
  const provider = createRazorpayProvider({ keyId: "rzp_test_synthetic", keySecret, webhookSecret: secret, mode: "test" });
  const raw = Buffer.from(JSON.stringify({ event: "payment.captured", payload: {} }));
  const validSig = hmacHex(secret, raw);
  assert.equal(provider.verifyWebhook(raw, validSig), true);
  assert.equal(provider.verifyWebhook(Buffer.from(raw.toString() + " "), validSig), false);
  assert.equal(provider.verifyWebhook(raw, "deadbeef"), false);
  assert.equal(provider.verifyWebhook(raw, "z".repeat(64)), false);
  assert.equal(provider.verifyCheckout("order_1", "pay_1", hmacHex(keySecret, "order_1|pay_1")), true);
  assert.equal(provider.verifyCheckout("order_1", "pay_1", hmacHex(keySecret, "pay_1|order_1")), false);
  assert.equal(provider.verifySubscription("sub_1", "pay_1", hmacHex(keySecret, "pay_1|sub_1")), true);
  assert.equal(provider.verifySubscription("sub_1", "pay_1", hmacHex(keySecret, "sub_1|pay_1")), false);

  const noWebhookSecret = createRazorpayProvider({ keyId: "rzp_test_synthetic", keySecret, webhookSecret: "", mode: "test" });
  assert.equal(noWebhookSecret.verifyWebhook(raw, validSig), false);
});

test("errorHandler never leaks internal error messages, connection strings, or stack traces", async (t) => {
  const mini = express();
  mini.use((req, res, next) => { res.locals.requestId = "req-test-1"; next(); });
  mini.get("/boom", () => { throw new Error("mongodb+srv://secretUser:secretPass@cluster.example.net"); });
  mini.use(errorHandler({ error() {}, warn() {} }));
  const server = mini.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });

  const res = await fetch(`http://127.0.0.1:${server.address().port}/boom`);
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.equal(body.error.code, "INTERNAL_ERROR");
  assert.equal(body.requestId, "req-test-1");
  assert.ok(!JSON.stringify(body).includes("secretPass"));
  assert.ok(!JSON.stringify(body).includes("stack"));
});

test("env.js rejects live Razorpay keys outside production and keeps optional risky flags off by default", () => {
  const defaults = parseEnv(baseEnv);
  assert.equal(defaults.admin.reportsEnabled, false);
  assert.equal(defaults.engagement.supportAttachmentsEnabled, false);
  assert.equal(defaults.engagement.notificationsPushEnabled, false);
  assert.equal(defaults.engagement.notificationsEmailEnabled, false);
  assert.throws(() => parseEnv({
    ...baseEnv,
    NODE_ENV: "development",
    RAZORPAY_KEY_ID: "rzp_live_1234567890",
    RAZORPAY_KEY_SECRET: "synthetic_secret_value_123",
  }));
});
