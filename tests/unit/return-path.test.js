import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizePhone } from "../../src/lib/address-validation.js";
import { pageAfterSignIn } from "../../src/lib/return-path.js";

test("sign-in returns only to pages of this website that the role may open", () => {
  assert.equal(pageAfterSignIn("/dashboard/orders/FB-1?x=1", "CUSTOMER"), "/dashboard/orders/FB-1?x=1");
  assert.equal(pageAfterSignIn("/checkout", "CUSTOMER"), "/checkout");
  assert.equal(pageAfterSignIn("/admin/orders", "ADMIN"), "/admin/orders");
  for (const target of [undefined, null, "", 5, {}, "https://evil.example.test", "//evil.example.test", "/\\evil.example.test", "/dashboard\\evil", "/dashboard/ x",
    "javascript:alert(1)", "/dashboardevil", "/login", "/admin", "/delivery"]) {
    assert.equal(pageAfterSignIn(target, "CUSTOMER"), "/dashboard", String(target));
  }
  assert.equal(pageAfterSignIn("/admin", "DELIVERY_AGENT"), "/delivery");
  assert.equal(pageAfterSignIn(null, "ADMIN"), "/admin");
});

test("Indian mobile numbers gain their country code, and other numbers stay as typed", () => {
  for (const typed of ["9000000000", "090000 00000", "(90000) 00-000"]) assert.equal(normalizePhone(typed), "+919000000000");
  assert.equal(normalizePhone("+44 20 7946 0000"), "+442079460000");
  assert.equal(normalizePhone("12345"), "12345");
});
