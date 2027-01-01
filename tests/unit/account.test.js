import assert from "node:assert/strict";
import { test } from "node:test";
import { closureBlockerLabels } from "../../src/lib/account-api.js";
import { pageAfterSignIn } from "../../src/lib/return-path.js";

test("return path allows customer account routes and rejects open redirects", () => {
  assert.equal(pageAfterSignIn("/account", "CUSTOMER"), "/account");
  assert.equal(pageAfterSignIn("/account/orders", "CUSTOMER"), "/account/orders");
  assert.equal(pageAfterSignIn("/account/privacy", "CUSTOMER"), "/account/privacy");
  assert.equal(pageAfterSignIn("/weekly-menu", "CUSTOMER"), "/weekly-menu");
  assert.equal(pageAfterSignIn("/build-your-box", "CUSTOMER"), "/build-your-box");
  assert.equal(pageAfterSignIn("https://evil.example/account", "CUSTOMER"), "/dashboard");
  assert.equal(pageAfterSignIn("//evil.example", "CUSTOMER"), "/dashboard");
  assert.equal(pageAfterSignIn("/admin", "CUSTOMER"), "/dashboard");
});

test("closure blocker labels explain every server blocker code", () => {
  for (const code of ["ACTIVE_ORDERS", "OPEN_CHECKOUT", "ACTIVE_SUBSCRIPTIONS", "PENDING_PAYMENTS", "OPEN_REFUNDS"]) {
    assert.ok(typeof closureBlockerLabels[code] === "string" && closureBlockerLabels[code].length > 10);
  }
});
