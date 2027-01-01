import assert from "node:assert/strict";
import { test } from "node:test";
import { couponCreate, couponPreview } from "../../server/src/validators/commerce.js";
import { couponBody, couponForm, couponProblems, couponRule, discountText, fromIndia, indiaInput, parsePercent } from "../../src/lib/coupon-forms.js";

const filled = (more) => ({ ...couponForm(null), code: "save10", percent: "10", startsAt: "2027-01-01T00:00", expiresAt: "2027-02-01T00:00", ...more });

test("percentages and rupees are read as people write them", () => {
  assert.deepEqual(["10", "12.5", "0.01", "100", "100.01", "0", "-5", "1.234", "ten", ""].map(parsePercent), [1000, 1250, 1, 10000, null, null, null, null, null, null]);
  assert.deepEqual(couponRule(filled({ maxDiscount: "150.50", minimum: "499" })), { discountType: "percentage", amountMinor: null, discountBasisPoints: 1000, maxDiscountMinor: 15050, minimumSubtotalMinor: 49900 });
  assert.deepEqual(couponRule(filled({ discountType: "fixed", amount: "100", maxDiscount: "50" })), { discountType: "fixed", amountMinor: 10000, discountBasisPoints: null, maxDiscountMinor: null, minimumSubtotalMinor: 0 });
});

test("times mean India time on every computer", () => {
  assert.equal(fromIndia("2027-01-01T00:00").toISOString(), "2026-12-31T18:30:00.000Z");
  assert.equal(indiaInput("2026-12-31T18:30:00.000Z"), "2027-01-01T00:00");
  assert.equal(fromIndia(""), null);
});

test("problems carry the field names of the API", () => {
  assert.deepEqual(Object.keys(couponProblems(couponForm(null))).sort(), ["code", "discountBasisPoints", "expiresAt", "startsAt"]);
  assert.deepEqual(couponProblems(filled()), {});
  assert.deepEqual(Object.keys(couponProblems(filled({ code: "a b", percent: "101", minimum: "x", maxDiscount: "0", expiresAt: "2027-01-01T00:00", totalLimit: "5", perCustomerLimit: "6" }))).sort(),
    ["code", "discountBasisPoints", "expiresAt", "maxDiscountMinor", "minimumSubtotalMinor", "perCustomerLimit"]);
  assert.deepEqual(Object.keys(couponProblems(filled({ discountType: "fixed", percent: "", totalLimit: "1.5" }))).sort(), ["amountMinor", "totalLimit"]);
});

test("the API accepts what the form sends", () => {
  for (const form of [filled(), filled({ discountType: "fixed", amount: "75.25", description: " Launch ", products: [{ id: "a".repeat(24), name: "Palak" }], totalLimit: "50", perCustomerLimit: "1", firstOrderOnly: true })]) {
    const result = couponCreate.safeParse(couponBody(form));
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
    assert.equal(couponPreview.safeParse({ ...couponRule(form), sampleMinor: 50000 }).success, true);
  }
});

test("a saved coupon opens with the same values", () => {
  const saved = { code: "SAVE10", description: null, discountType: "percentage", amountMinor: null, discountBasisPoints: 1250, maxDiscountMinor: 10000, minimumSubtotalMinor: 0, products: [], categories: [{ id: "b".repeat(24), name: "Dinner" }], startsAt: "2026-12-31T18:30:00.000Z", expiresAt: "2027-01-31T18:30:00.000Z", totalLimit: null, perCustomerLimit: 2, firstOrderOnly: false };
  const { categories, products, ...same } = saved;
  assert.deepEqual(couponBody(couponForm(saved)), { ...same, productIds: products, categoryIds: categories.map(({ id }) => id) });
  assert.deepEqual([discountText(saved).replace(/\s/g, " "), discountText({ discountType: "fixed", amountMinor: 7500 })], ["12.5% off, at most ₹100.00", "₹75.00 off"]);
});
