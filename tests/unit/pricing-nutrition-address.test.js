import assert from "node:assert/strict";
import { test } from "node:test";
import { addressErrors, normalizeAddress } from "../../src/lib/address-validation.js";
import { linePrice } from "../../src/lib/line-price.js";
import { listedNutrients, nutrientText } from "../../src/lib/nutrition.js";

const roti = { code: "extra-roti", name: "Extra Roti (4 pcs)", unitAmountMinor: 3900 };

test("ISSUE-02/08: a cart line splits into base and add-ons that add up to its unit price", () => {
  const line = { persons: 2, addOns: [roti], unitAmountMinor: 53700, quantity: 1 };
  assert.deepEqual(linePrice(line), { baseMinor: 49800, unitMinor: 53700, servings: 2 });
});

test("ISSUE-08: quote and order lines reconcile with their quantity and line amount", () => {
  const line = { servings: 2, addOns: [roti], baseUnitAmountMinor: 49800, quantity: 3, lineAmountMinor: 161100 };
  assert.equal(linePrice(line).unitMinor * line.quantity, line.lineAmountMinor);
});

test("an extra that is in the kit twice counts twice", () => {
  const line = { servings: 2, addOns: [{ ...roti, quantity: 2 }], baseUnitAmountMinor: 49800, quantity: 2, lineAmountMinor: 115200 };
  assert.deepEqual(linePrice(line), { baseMinor: 49800, unitMinor: 57600, servings: 2 });
});

test("ISSUE-07: a nutrition value that nobody entered is not shown as zero", () => {
  assert.equal(nutrientText(undefined, "g"), "Not listed");
  assert.equal(nutrientText(null, "g"), "Not listed");
  assert.equal(nutrientText(0, "g"), "0 g");
  assert.equal(nutrientText(18.55, "g"), "18.6 g");
  assert.deepEqual(listedNutrients({ energyKcal: 320 }, { fatG: 0 }).map(([key]) => key), ["energyKcal", "fatG"]);
  assert.deepEqual(listedNutrients({}, undefined), []);
});

const valid = { recipientName: "Test Buyer", phone: "+919000000000", building: "Flat 1", line1: "Example Street", city: "Mumbai", state: "Maharashtra", postalCode: "400001" };

test("ISSUE-03: blank and whitespace-only address fields are rejected", () => {
  const blank = Object.fromEntries(Object.keys(valid).map((key) => [key, "   "]));
  assert.deepEqual(Object.keys(addressErrors(normalizeAddress(blank))).sort(), Object.keys(valid).sort());
  assert.deepEqual(addressErrors(normalizeAddress(valid)), {});
});

test("ISSUE-03: PIN codes and phone numbers must be valid Indian formats", () => {
  for (const postalCode of ["012345", "4000", "40000A"]) assert.ok(addressErrors({ ...valid, postalCode }).postalCode, postalCode);
  assert.ok(addressErrors(normalizeAddress({ ...valid, phone: "12345" })).phone);
  assert.equal(normalizeAddress({ ...valid, phone: "98765 43210" }).phone, "+919876543210");
  assert.equal(normalizeAddress({ ...valid, phone: "09876543210" }).phone, "+919876543210");
});
