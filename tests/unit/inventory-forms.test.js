import assert from "node:assert/strict";
import { test } from "node:test";
import * as api from "../../server/src/utils/stock-fields.js";
import { units } from "../../server/src/utils/units.js";
import { unitsFor } from "../../src/lib/admin-forms.js";
import { availabilityText } from "../../src/lib/catalogue-labels.js";
import {
  adjustBody, adjustForm, adjustProblems, changeText, checkQuantity, checkThreshold, dayText, orAmount, quantityText, receiptBody, receiptForm, receiptProblems, today,
} from "../../src/lib/inventory-forms.js";
import * as labels from "../../src/lib/stock-labels.js";

const paneer = { id: "a".repeat(24), name: "Paneer", baseUnit: "g", displayUnit: "kg", expiryPolicy: "tracked" };

test("every code of the API has a label, and no label is made up", () => {
  for (const name of ["batchStatuses", "movementTypes", "reservationStates", "adjustmentTypes", "wasteReasons", "alertTypes", "alertStates", "stockLevels", "batchSorts", "expiryPolicies"]) {
    assert.deepEqual(labels[name].map(([code]) => code).sort(), [...api[name]].sort(), name);
  }
  assert.deepEqual(["g", "ml", "pc", "pack"].flatMap((unit) => unitsFor(unit).map(([code]) => code)).sort(), Object.keys(units).sort());
});

test("quantities are written in a readable unit", () => {
  assert.deepEqual([[1250, "g"], [999, "g"], [0.001, "g"], [2000, "ml"], [1, "pc"], [12, "pc"], [0, "pack"], [1000.001, "g"]].map(([value, unit]) => quantityText(value, unit)),
    ["1.25 kg", "999 g", "0.001 g", "2 l", "1 piece", "12 pieces", "0 packs", "1.000001 kg"]);
  assert.deepEqual([changeText(500, "g"), changeText(-2000, "g"), changeText(0, "g")], ["+500 g", "−2 kg", "—"]);
});

test("dates stay on the same day, and today is the day in India", () => {
  assert.match(dayText("2027-01-31"), /^31 Jan 2027$/);
  assert.equal(today(new Date("2027-01-09T18:29:00Z")), "2027-01-09");
  assert.equal(today(new Date("2027-01-09T18:31:00Z")), "2027-01-10");
});

test("a receipt sends what is known and leaves the rest out", () => {
  const form = { ...receiptForm(paneer), quantity: "2.5", receivedOn: "2027-01-10", expiresOn: "2027-02-01" };
  assert.deepEqual(receiptBody(form), { ingredientId: paneer.id, quantity: 2.5, unit: "kg", receivedOn: "2027-01-10", expiresOn: "2027-02-01" });
  assert.deepEqual(receiptBody({ ...form, cost: "0", supplier: { id: "b".repeat(24) }, lotNumber: " L1 " }), { ingredientId: paneer.id, supplierId: "b".repeat(24), quantity: 2.5, unit: "kg", costMinor: 0, receivedOn: "2027-01-10", expiresOn: "2027-02-01", lotNumber: "L1" });
  assert.deepEqual(receiptProblems(form, "2027-01-10"), {});
});

test("a receipt names each wrong field", () => {
  const good = { ...receiptForm(paneer), quantity: "2", receivedOn: "2027-01-10", expiresOn: "2027-02-01" };
  const wrong = (change) => Object.keys(receiptProblems({ ...good, ...change }, "2027-01-10"));
  assert.deepEqual(wrong({ ingredient: null }), ["ingredientId"]);
  for (const quantity of ["", "0", "-1", "1e3", "2,5"]) assert.deepEqual(wrong({ quantity }), ["quantity"], quantity);
  assert.deepEqual([wrong({ cost: "ten" }), wrong({ receivedOn: "2027-01-11" }), wrong({ expiresOn: "" }), wrong({ expiresOn: "2027-01-09" }), wrong({ manufacturedOn: "2027-01-12" }), wrong({ reference: "a b" })],
    [["costMinor"], ["receivedOn"], ["expiresOn"], ["expiresOn"], ["manufacturedOn"], ["reference"]]);
  assert.deepEqual(wrong({ ingredient: { ...paneer, expiryPolicy: "non-expiring" }, expiresOn: "" }), []);
  assert.match(checkQuantity("1.5", "pc"), /whole/);
});

test("a correction needs a reason, and waste needs its own", () => {
  const form = { ...adjustForm("g"), quantity: "0", reason: "Shelf counted" };
  assert.deepEqual(adjustProblems(form), {}, "An empty batch is a valid count.");
  assert.deepEqual(Object.keys(adjustProblems({ ...form, type: "WASTE", reason: " " })), ["quantity", "wasteReason", "reason"]);
  assert.deepEqual(adjustBody({ ...form, type: "WASTE", quantity: "5", wasteReason: "SPOILAGE" }, 3), { version: 3, type: "WASTE", quantity: 5, unit: "g", wasteReason: "SPOILAGE", reason: "Shelf counted" });
  assert.ok(!("wasteReason" in adjustBody({ ...form, wasteReason: "SPOILAGE" }, 3)));
});

test("an empty limit stays unset, and unknown stock is not called sold out", () => {
  assert.deepEqual([orAmount(""), orAmount("0"), orAmount("12.5"), checkThreshold(""), Boolean(checkThreshold("many"))], [null, 0, 12.5, null, true]);
  assert.notEqual(availabilityText("UNKNOWN"), availabilityText("UNAVAILABLE"));
});
