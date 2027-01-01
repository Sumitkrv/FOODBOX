import assert from "node:assert/strict";
import { test } from "node:test";
import { selectionKey } from "../src/models/cart.js";
import { allocateDiscount, basisPoints, couponPhase, discountFor, evaluateCoupon } from "../src/services/coupon-rules.js";
import { cartChange, cartItem, cartMerge, cartPreview, couponCreate, couponPreview, couponUpdate } from "../src/validators/commerce.js";

const day = 86_400_000;
const line = (id, lineAmountMinor, fields = {}) => ({ id, lineAmountMinor, productId: id, categoryIds: [], ...fields });
const coupon = (fields = {}) => ({
  code: "TEST", status: "active", discountType: "percentage", discountBasisPoints: 1000, minimumSubtotalMinor: 0,
  startsAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + day), products: [], categories: [], ...fields,
});
const check = (rule, lines, context) => evaluateCoupon(rule, lines, { signedIn: true, ...context });
const reason = (rule, lines, context) => check(rule, lines, context).problem?.reason;

test("percentages round half up to a whole paisa", () => {
  assert.equal(basisPoints(53_700, 1000), 5370);
  assert.deepEqual([basisPoints(5, 1000), basisPoints(4, 1000), basisPoints(1, 10_000), basisPoints(0, 1000)], [1, 0, 1, 0]);
  assert.equal(basisPoints(9_007_199_254_740_991, 10_000), 9_007_199_254_740_991, "Large amounts stay exact.");
});

test("discounts respect their maximum and never exceed the eligible amount", () => {
  assert.equal(discountFor(coupon(), 53_700), 5370);
  assert.equal(discountFor(coupon({ maxDiscountMinor: 2000 }), 53_700), 2000);
  assert.equal(discountFor(coupon({ discountType: "fixed", amountMinor: 10_000 }), 53_700), 10_000);
  assert.equal(discountFor(coupon({ discountType: "fixed", amountMinor: 90_000 }), 53_700), 53_700);
});

test("a discount is split in proportion and always adds up", () => {
  const shares = (amounts, discount) => [...allocateDiscount(amounts.map((amount, index) => line(String(index), amount)), discount).values()];
  assert.deepEqual(shares([30_000, 20_000], 10_000), [6000, 4000]);
  assert.deepEqual(shares([100, 100, 100], 100), [34, 33, 33], "An equal remainder goes to the earlier line.");
  assert.deepEqual(shares([1, 1, 1], 1), [1, 0, 0]);
  assert.deepEqual(shares([50_000, 10], 0), [0, 0]);
  assert.throws(() => shares([10], 11), RangeError);
  let seed = 7;
  const random = (max) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
  for (let round = 0; round < 500; round += 1) {
    const amounts = Array.from({ length: 1 + random(12) }, () => 1 + random(200_000));
    const discount = random(amounts.reduce((sum, amount) => sum + amount, 0) + 1);
    const result = shares(amounts, discount);
    assert.equal(result.reduce((sum, share) => sum + share, 0), discount);
    assert.ok(result.every((share, index) => share >= 0 && share <= amounts[index]), "No line pays less than nothing.");
    assert.deepEqual(shares(amounts, discount), result, "The same input gives the same split.");
  }
});

test("only eligible lines count for the minimum and carry the discount", () => {
  const lines = [line("a", 30_000), line("b", 20_000, { categoryIds: ["paneer"] }), line("c", 50_000), line("broken", null)];
  const byProduct = check(coupon({ products: ["a"] }), lines);
  assert.deepEqual([byProduct.eligibleMinor, byProduct.discountMinor, [...byProduct.shares]], [30_000, 3000, [["a", 3000]]]);
  assert.equal(check(coupon({ products: ["a"], categories: ["paneer"] }), lines).eligibleMinor, 50_000, "The two lists are a union.");
  assert.equal(check(coupon(), lines).eligibleMinor, 100_000, "A line without a valid price never counts.");
  assert.equal(reason(coupon({ products: ["x"] }), lines), "NO_ELIGIBLE_ITEMS");
  assert.equal(reason(coupon({ products: ["a"], minimumSubtotalMinor: 30_001 }), lines), "MINIMUM_NOT_MET");
  assert.equal(reason(coupon({ products: ["a"], minimumSubtotalMinor: 30_000 }), lines), undefined);
});

test("status, dates, and limits decide in the documented order", () => {
  const lines = [line("a", 30_000)], now = new Date("2026-06-01T00:00:00Z");
  const at = (from, to, fields) => coupon({ startsAt: new Date(from), expiresAt: new Date(to), ...fields });
  assert.equal(couponPhase(at("2026-06-01", "2026-06-02"), now), "running", "The start belongs to the period.");
  assert.equal(couponPhase(at("2026-05-01", "2026-06-01"), now), "expired", "The end does not.");
  assert.equal(couponPhase(at("2026-06-02", "2026-06-03"), now), "scheduled");
  assert.equal(couponPhase(at("2026-05-01", "2026-06-03", { status: "disabled" }), now), "inactive");
  assert.equal(couponPhase(at("2026-05-01", "2026-05-02", { status: "archived" }), now), "archived");

  // A wrong code, a switched-off one, and a future one cannot be told apart.
  const hidden = [null, coupon({ status: "disabled" }), coupon({ status: "archived" }), coupon({ startsAt: new Date(Date.now() + 1000) }), coupon({ status: "disabled", expiresAt: new Date(0) })];
  assert.deepEqual(new Set(hidden.map((rule) => JSON.stringify(check(rule, lines)))).size, 1);
  assert.equal(reason(null, lines), "UNAVAILABLE");
  assert.equal(reason(coupon({ expiresAt: new Date(Date.now() - 1000) }), lines), "EXPIRED");
  assert.equal(reason(coupon({ perCustomerLimit: 1 }), lines, { signedIn: false }), "SIGN_IN_REQUIRED");
  assert.equal(reason(coupon({ totalLimit: 1 }), lines, { signedIn: false, usage: { total: 0 } }), undefined);
  assert.equal(reason(coupon({ perCustomerLimit: 2 }), lines, { usage: { customer: 2 } }), "CUSTOMER_LIMIT");
  assert.equal(reason(coupon({ totalLimit: 5 }), lines, { usage: { total: 5 } }), "USED_UP");
  assert.equal(reason(coupon({ firstOrderOnly: true }), lines, { usage: { hasOrdered: true } }), "FIRST_ORDER_ONLY");
});

test("a selection has one identity, whatever the order of its extras", () => {
  const item = (fields) => ({ mealKit: "kit", configurationSku: "KIT-2", addOns: [{ code: "roti", quantity: 1 }, { code: "raita", quantity: 2 }], ...fields });
  assert.equal(selectionKey(item()), selectionKey(item({ addOns: [...item().addOns].reverse(), quantity: 9 })));
  for (const other of [{ mealKit: "other" }, { configurationSku: "KIT-4" }, { addOns: [] }, { addOns: [{ code: "roti", quantity: 2 }, { code: "raita", quantity: 2 }] }]) {
    assert.notEqual(selectionKey(item()), selectionKey(item(other)));
  }
  assert.equal(selectionKey(item({ addOns: undefined, addOnCodes: ["roti"] })), selectionKey(item({ addOns: [{ code: "roti", quantity: 1 }] })), "Older lines had one of each.");
});

test("cart and coupon requests accept only the fields they need", () => {
  const productId = "a".repeat(24), choice = { productId, variantId: "KIT-2" }, ref = "line-1";
  assert.deepEqual(cartItem.parse(choice), { ...choice, addOns: [], quantity: 1 });
  for (const extra of [{ priceMinor: 1 }, { userId: productId }, { name: "Kit" }, { quantity: 0 }, { quantity: 26 }, { quantity: 1.5 }]) {
    assert.equal(cartItem.safeParse({ ...choice, ...extra }).success, false, JSON.stringify(extra));
  }
  assert.equal(cartChange.safeParse({ version: 1 }).success, false, "A change needs a change.");
  assert.equal(cartChange.safeParse({ version: 1, quantity: 2, user: productId }).success, false);
  assert.equal(cartPreview.safeParse({ items: [{ ...choice, ref, quantity: 400 }] }).success, true, "An excessive quantity is reported per line.");
  assert.equal(cartPreview.safeParse({ items: [{ ...choice, ref, quantity: 1 }, { ...choice, ref, quantity: 1 }] }).success, false);
  assert.equal(cartMerge.safeParse({ items: Array.from({ length: 51 }, (_, index) => ({ ...choice, ref: `r${index}`, quantity: 1 })) }).success, false);
  assert.equal(cartMerge.safeParse({ items: [{ ...choice, ref, quantity: 1 }], userId: productId }).success, false);

  const rule = { code: " save10 ", discountType: "percentage", discountBasisPoints: 1000, startsAt: "2026-01-01T00:00:00Z", expiresAt: "2026-02-01T00:00:00Z" };
  assert.deepEqual([couponCreate.parse(rule).code, couponCreate.parse(rule).state], ["SAVE10", "inactive"]);
  for (const extra of [{ discountBasisPoints: 10_001 }, { amountMinor: -1 }, { usage: 1 }, { redemptionRevision: 5 }, { code: "a b" }, { totalLimit: 0 }]) {
    assert.equal(couponCreate.safeParse({ ...rule, ...extra }).success, false, JSON.stringify(extra));
  }
  assert.equal(couponUpdate.safeParse({ version: 0, code: "OTHER" }).success, false, "A code never changes.");
  assert.equal(couponPreview.safeParse({ discountType: "fixed", sampleMinor: 100 }).success, false);
});
