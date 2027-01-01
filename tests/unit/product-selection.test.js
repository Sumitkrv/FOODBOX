import assert from "node:assert/strict";
import { test } from "node:test";
import { explainChanges, extrasFor, fitChoice, provisionalPrice, startingChoice } from "../../src/lib/product-selection.js";

const kit = {
  variants: [
    { id: "KIT-1", label: "1 serving", servings: 1, priceMinor: 24900, available: false },
    { id: "KIT-2", label: "2 servings", servings: 2, priceMinor: 49800, available: true },
    { id: "KIT-4", label: "4 servings", servings: 4, priceMinor: 89900, available: true },
  ],
  addOns: [
    { id: "extra-roti", name: "Extra Roti", priceMinor: 3900, minQuantity: 1, maxQuantity: 3, variants: ["KIT-1", "KIT-2", "KIT-4"] },
    { id: "extra-paneer", name: "Extra Paneer", priceMinor: 7900, minQuantity: 1, maxQuantity: 1, variants: ["KIT-2"] },
  ],
};
const choice = { variantId: "KIT-2", quantity: 1, extras: { "extra-roti": { name: "Extra Roti", quantity: 1 } } };
const change = (work) => { const copy = structuredClone(kit); work(copy); return copy; };

test("the page starts with the linked size, else the cheapest one that can be ordered", () => {
  assert.equal(startingChoice(kit, "KIT-4").variantId, "KIT-4");
  assert.equal(startingChoice(kit, "gone").variantId, "KIT-2");
  assert.equal(startingChoice({ variants: [] }).variantId, null);
});

test("kit price plus extras gives the total, also for several kits", () => {
  assert.equal(provisionalPrice(kit, choice).subtotalMinor, 53700);
  assert.equal(provisionalPrice(kit, { ...choice, quantity: 2 }).subtotalMinor, 107400);
  assert.equal(provisionalPrice(kit, { ...choice, extras: { "extra-roti": { quantity: 2 } } }).kitMinor, 57600);
  assert.equal(provisionalPrice(kit, { ...choice, variantId: "gone" }), null);
});

test("an extra that does not fit the new size is removed with an explanation", () => {
  assert.deepEqual(extrasFor(kit, "KIT-4").map(({ id }) => id), ["extra-roti"]);
  const wanted = { variantId: "KIT-4", quantity: 2, extras: { ...choice.extras, "extra-paneer": { name: "Extra Paneer", quantity: 1 } } };
  const fitted = fitChoice(kit, wanted);
  assert.deepEqual(Object.keys(fitted.choice.extras), ["extra-roti"]);
  assert.equal(fitted.choice.quantity, 2);
  assert.deepEqual(fitted.removed, ["Extra Paneer was removed, because it is not offered with “4 servings”."]);
  assert.match(fitChoice(kit, { ...choice, extras: { "extra-roti": { name: "Extra Roti", quantity: 9 } } }).removed[0], /changed to 3/);
});

test("changes to the chosen size and extras are explained, and others are not", () => {
  assert.deepEqual(explainChanges(kit, kit, choice), []);
  assert.deepEqual(explainChanges(kit, change((next) => { next.variants[2].priceMinor = 1; }), choice), [], "another size does not matter");
  assert.deepEqual(explainChanges(kit, change((next) => { next.variants[1].priceMinor = 52800; }), choice), ["“2 servings” now costs ₹528.00 instead of ₹498.00."]);
  assert.deepEqual(explainChanges(kit, change((next) => { next.addOns[0].priceMinor = 4900; }), choice), ["Extra Roti now costs ₹49.00 instead of ₹39.00."]);
  assert.match(explainChanges(kit, change((next) => { next.addOns.shift(); }), choice)[0], /^Extra Roti was removed/);
  assert.match(explainChanges(kit, change((next) => { next.variants.splice(1, 1); }), choice)[0], /no longer offered/);
  assert.match(explainChanges(kit, change((next) => { next.variants[1].available = false; }), choice)[0], /cannot be ordered/);
});
