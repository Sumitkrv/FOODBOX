import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";

test("development can boot unconfigured and parses exact origin lists", () => {
  const config = parseEnv({
    MONGODB_URI: "",
    MONGODB_DB_NAME: "",
    CORS_ORIGINS: "https://app.example.test, https://app.example.test ",
    PORT: "4500",
  });
  assert.equal(config.port, 4500);
  assert.equal(config.mongoUri, undefined);
  assert.deepEqual(config.corsOrigins, ["https://app.example.test"]);
});

test("production requires database settings and rejects unsafe configuration", () => {
  assert.throws(() => parseEnv({ NODE_ENV: "production" }), /MONGODB_URI/);
  assert.throws(() => parseEnv({ MONGODB_DB_NAME: "foodbox" }), /MONGODB_URI/);
  assert.throws(() => parseEnv({ CORS_ORIGINS: "*" }), /CORS_ORIGINS/);
  assert.throws(() => parseEnv({ CORS_ORIGINS: "https://app.example.test/path" }), /CORS_ORIGINS/);
  assert.throws(() => parseEnv({ NODE_ENV: "production", CORS_ORIGINS: "http://app.example.test" }), /HTTPS/);
  assert.throws(() => parseEnv({ PORT: "5e3", TRUST_PROXY_HOPS: "true" }), /PORT.*TRUST_PROXY_HOPS/);
});

test("invalid environment reports field names without echoing connection inputs", () => {
  const invalidValue = "sensitive-placeholder";
  assert.throws(() => parseEnv({ MONGODB_URI: invalidValue }), (error) => {
    assert.match(error.message, /MONGODB_URI/);
    assert.ok(!error.message.includes(invalidValue));
    return true;
  });
});

test("stock hold and sweep times have safe defaults and limits", () => {
  assert.deepEqual(parseEnv({}).inventory, { holdSeconds: 900, sweepSeconds: 60 });
  assert.deepEqual(parseEnv({ INVENTORY_RESERVATION_TTL_SECONDS: "120", INVENTORY_SWEEP_INTERVAL_SECONDS: "5" }).inventory, { holdSeconds: 120, sweepSeconds: 5 });
  for (const [name, value] of [["INVENTORY_RESERVATION_TTL_SECONDS", "59"], ["INVENTORY_RESERVATION_TTL_SECONDS", "0"], ["INVENTORY_SWEEP_INTERVAL_SECONDS", "4000"], ["INVENTORY_SWEEP_INTERVAL_SECONDS", "off"]]) {
    assert.throws(() => parseEnv({ [name]: value }), new RegExp(name));
  }
});

test("the checkout has no assumed tax rule, and its holds and calendar have safe limits", () => {
  const empty = parseEnv({});
  assert.deepEqual([empty.checkout.tax, empty.checkout.holdSeconds, empty.delivery], [undefined, 900, { horizonDays: 7, timeZone: "Asia/Kolkata" }]);
  assert.equal(parseEnv({ CHECKOUT_TAX_MODE: "", CHECKOUT_ITEM_TAX_BPS: "0" }).checkout.tax, undefined, "A rate alone decides nothing.");
  assert.deepEqual(parseEnv({ CHECKOUT_TAX_MODE: "additional", CHECKOUT_ITEM_TAX_BPS: "500", CHECKOUT_DELIVERY_TAX_BPS: "1800" }).checkout.tax, { mode: "additional", itemBps: 500, deliveryBps: 1800 });
  assert.equal(parseEnv({ CHECKOUT_TAX_MODE: "inclusive" }).checkout.tax.mode, "inclusive");
  for (const [name, value] of [["CHECKOUT_TAX_MODE", "none"], ["CHECKOUT_HOLD_TTL_SECONDS", "30"], ["CHECKOUT_HOLD_TTL_SECONDS", "3601"], ["DELIVERY_BOOKING_HORIZON_DAYS", "0"], ["DELIVERY_BOOKING_HORIZON_DAYS", "61"], ["DELIVERY_TIMEZONE", "UTC"]]) {
    assert.throws(() => parseEnv({ [name]: value }), new RegExp(name));
  }
  assert.throws(() => parseEnv({ CHECKOUT_TAX_MODE: "additional", CHECKOUT_ITEM_TAX_BPS: "500" }), /CHECKOUT_DELIVERY_TAX_BPS/);
});

test("cash on delivery stays off until it is switched on, and the cancellation cutoff has limits", () => {
  assert.deepEqual(parseEnv({}).orders, { codEnabled: false, cancelCutoffMinutes: 0 });
  assert.deepEqual(parseEnv({ ORDER_COD_ENABLED: "true", ORDER_CANCEL_CUTOFF_MINUTES: "90" }).orders, { codEnabled: true, cancelCutoffMinutes: 90 });
  assert.equal(parseEnv({ ORDER_COD_ENABLED: "false" }).orders.codEnabled, false);
  for (const [name, value] of [["ORDER_COD_ENABLED", "yes"], ["ORDER_CANCEL_CUTOFF_MINUTES", "-1"], ["ORDER_CANCEL_CUTOFF_MINUTES", "10081"]]) {
    assert.throws(() => parseEnv({ [name]: value }), new RegExp(name));
  }
});

test("sign-in settings are optional as a group and strict when used", () => {
  const secret = Buffer.alloc(32, 7).toString("base64url");
  const base = { AUTH_SECRET: secret, APP_ORIGIN: "http://localhost:5173" };
  const config = parseEnv(base);
  assert.deepEqual([config.google, config.emailMode, config.accessTokenTtlSeconds, config.sessionTtlDays, config.rememberTtlDays], [undefined, "off", 900, 7, 30]);
  const google = { ...base, GOOGLE_CLIENT_ID: "1234567890.apps.example.test", GOOGLE_CLIENT_SECRET: "test-client-secret" };
  assert.equal(parseEnv(google).google.callbackUrl, "http://localhost:5173/api/v1/auth/google/callback");
  assert.throws(() => parseEnv({ ...google, GOOGLE_CLIENT_SECRET: "" }), /GOOGLE_CLIENT_SECRET/);
  assert.throws(() => parseEnv({ ...google, GOOGLE_CALLBACK_URL: "http://localhost:4000/api/v1/auth/google/callback" }), /GOOGLE_CALLBACK_URL/);
  assert.throws(() => parseEnv({ AUTH_SECRET: "short", APP_ORIGIN: "http://localhost:5173" }), /AUTH_SECRET/);
  assert.throws(() => parseEnv({ ...base, AUTH_REFRESH_TTL_DAYS: "20", AUTH_REMEMBER_TTL_DAYS: "10" }), /AUTH_REMEMBER_TTL_DAYS/);
  assert.throws(() => parseEnv({ ...base, AUTH_EMAIL_MODE: "smtp" }), /SMTP_HOST/);
});
