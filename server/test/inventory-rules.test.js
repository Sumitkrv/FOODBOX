import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { StockBatch, StockMovement } from "../src/models/index.js";
import { portionMilli, scaleAmount } from "../src/services/portions.js";
import { stockLevel } from "../src/services/stock-alerts.js";
import { blockOf, byExpiry, planAllocations } from "../src/services/stock-allocation.js";
import { kitNeeds, kitsPossible, sumNeeds, takeKits } from "../src/services/stock-requirements.js";
import { shareOfCost } from "../src/services/stock-valuation.js";
import { dayEnd, dayOf, dayStart, isDay } from "../src/utils/india-time.js";
import { batchStatuses, batchTransitions, reservationStates, reservationTransitions } from "../src/utils/stock-fields.js";
import { fromMilli, maxMilli, recipeMilli, safeMilli, scaleMilli, stockMilli, wholeMilli } from "../src/utils/units.js";
import { adjustBody, batchQuery, movementQuery, receiveBody } from "../src/validators/inventory.js";

/* ---------- Quantities ---------- */

test("stock quantities become whole thousandths of the base unit", () => {
  for (const [amount, unit, milli] of [[1, "kg", 1_000_000], [0.7, "kg", 700_000], [1.005, "kg", 1_005_000], [0.001, "g", 1], [1.1, "l", 1_100_000], [250, "ml", 250_000], [12, "pc", 12_000], [3, "pack", 3000], ["0.1", "g", 100]]) {
    assert.equal(stockMilli(amount, unit), milli, `${amount} ${unit}`);
  }
  assert.equal(fromMilli(stockMilli(0.1, "g") + stockMilli(0.2, "g")), 0.3, "The sum is exact, unlike 0.1 + 0.2.");
  assert.equal(stockMilli(0, "g", { allowZero: true }), 0);
});

test("unusable stock quantities are refused", () => {
  for (const [amount, unit] of [
    [0, "g"], [-1, "g"], [NaN, "g"], [Infinity, "g"], [null, "g"], ["", "g"], ["1e3", "g"], ["5 g", "g"], [1e21, "g"], [1e-7, "kg"], [0.0001, "g"], [0.1 + 0.2, "g"],
    [1.5, "pc"], [0.5, "pack"], [1, "cup"], [1, "constructor"], [100_000_001, "g"],
  ]) assert.throws(() => stockMilli(amount, unit), RangeError, `${amount} ${unit}`);
  assert.equal(stockMilli(100_000_000, "g"), maxMilli);
  assert.throws(() => safeMilli(Number.MAX_SAFE_INTEGER + 1), RangeError);
  assert.throws(() => safeMilli(1.5), RangeError);
});

test("recipe amounts scale to the nearest thousandth, and pieces round up", () => {
  assert.equal(recipeMilli(0.5, "pc"), 500, "A recipe may use half an onion.");
  assert.equal(recipeMilli(0.0005, "g"), 1);
  assert.equal(scaleMilli(200_000, 4, 2), 400_000);
  assert.equal(scaleMilli(100_000, 1, 3), 33_333);
  assert.equal(scaleMilli(100_000, 2, 3), 66_667);
  assert.deepEqual([wholeMilli(1500, "pc"), wholeMilli(1500, "pack"), wholeMilli(1500, "g")], [2000, 2000, 1500]);
  const line = { amount: 3, unit: "pc", scaling: "linear" };
  assert.deepEqual(portionMilli(line, 1, 2), { milli: 2000, exact: 1500 });
  assert.deepEqual(scaleAmount(line, 1, 2), { amount: 2, exactAmount: 1.5 }, "The box and the stock use the same rule.");
  assert.equal(portionMilli({ ...line, scaling: "fixed" }, 8, 2).milli, 3000);
});

/* ---------- Requirements ---------- */

const records = (entries) => new Map(entries.map(([id, baseUnit = "g"]) => [id, { _id: id, baseUnit }]));
const ingredients = records([["paneer"], ["spinach"], ["onion", "pc"], ["flour"]]);
const line = (ingredient, amount, unit = "g", scaling = "linear") => ({ ingredient, amount, unit, scaling });
const palak = { servings: 2, ingredients: [line("paneer", 200), line("spinach", 100)] };
const plain = (needs) => Object.fromEntries([...needs].map(([id, { milli }]) => [id, fromMilli(milli)]));

test("needs follow the serving size, the number of kits, and the extras", () => {
  const four = kitNeeds({ recipe: palak, servings: 4, ingredients });
  assert.deepEqual([plain(four.needs), four.gaps], [{ paneer: 400, spinach: 200 }, []]);
  assert.deepEqual(plain(sumNeeds([{ needs: four.needs, quantity: 2 }])), { paneer: 800, spinach: 400 });
  const extras = [{ addOn: { slug: "extra-paneer", ingredients: [line("paneer", 50)] }, quantity: 2 }, { addOn: { slug: "roti", ingredients: [line("flour", 80), line("onion", 0.5, "pc")] }, quantity: 3 }];
  assert.deepEqual(plain(kitNeeds({ recipe: palak, servings: 4, addOns: extras, ingredients }).needs), { paneer: 500, spinach: 200, flour: 240, onion: 3 }, "The same ingredient is added up, and each extra is packed on its own.");
  const curry = kitNeeds({ recipe: { servings: 2, ingredients: [line("paneer", 250)] }, servings: 2, ingredients });
  assert.deepEqual(plain(sumNeeds([{ needs: four.needs, quantity: 1 }, { needs: curry.needs, quantity: 2 }])), { paneer: 900, spinach: 200 });
});

test("missing information is reported and never guessed", () => {
  const gaps = (input) => kitNeeds({ servings: 2, ingredients, ...input }).gaps;
  assert.deepEqual(gaps({ recipe: null }), [{ part: "RECIPE" }]);
  assert.deepEqual(gaps({ recipe: { servings: 2, ingredients: [] } }), [{ part: "RECIPE" }]);
  assert.deepEqual(gaps({ recipe: { servings: 2, ingredients: [line("saffron", 1)] } }), [{ part: "RECIPE", ingredient: "saffron" }]);
  assert.deepEqual(gaps({ recipe: { servings: 2, ingredients: [line("onion", 100, "g")] } }), [{ part: "RECIPE", ingredient: "onion" }], "Grams of something that is counted cannot be compared.");
  assert.deepEqual(gaps({ recipe: palak, addOns: [{ addOn: { slug: "raita", ingredients: [] }, quantity: 1 }] }), [{ part: "ADD_ON", addOn: "raita" }]);
});

test("different meals share one pool of ingredients", () => {
  const two = kitNeeds({ recipe: palak, servings: 2, ingredients }).needs;
  const butter = kitNeeds({ recipe: { servings: 2, ingredients: [line("paneer", 250)] }, servings: 2, ingredients }).needs;
  const pool = new Map([["paneer", 1_000_000], ["spinach", 9_000_000]]);
  assert.equal(kitsPossible(pool, two), 5);
  takeKits(pool, two, 3);
  assert.equal(pool.get("paneer"), 400_000);
  assert.equal(kitsPossible(pool, butter), 1, "Three Palak Paneer leave 400 g, which is one Butter Masala.");
  assert.equal(kitsPossible(new Map(), butter), 0);
});

/* ---------- First expired, first out ---------- */

const now = new Date("2027-01-10T06:00:00Z");
const batch = (id, onHand, day, fields = {}) => ({
  _id: id, ingredient: "paneer", unit: "g", status: "AVAILABLE", onHandMilli: onHand * 1000, reservedMilli: 0, receivedAt: new Date("2027-01-01"), ...(day && { expiresAt: new Date(`2027-01-${day}`) }), ...fields,
});
const need = (grams) => [{ ingredient: "paneer", unit: "g", quantityMilli: grams * 1000 }];
const plan = (grams, batches, options) => planAllocations(need(grams), batches, { until: now, ...options });
const chosen = ({ allocations }) => allocations.map(({ batch: id, quantityMilli }) => [id, quantityMilli / 1000]);

test("allocation takes the earliest expiry first and continues across batches", () => {
  assert.deepEqual(chosen(plan(300, [batch("a", 1000, "20")])), [["a", 300]]);
  const batches = [batch("b", 2000, "25"), batch("a", 1000, "20", { reservedMilli: 200_000 })];
  assert.deepEqual(chosen(plan(1200, batches)), [["a", 800], ["b", 400]]);
  assert.deepEqual(chosen(plan(2800, batches)), [["a", 800], ["b", 2000]]);
});

test("the same expiry is decided by delivery time and then by ID", () => {
  const same = [batch("c", 10, "20"), batch("b", 10, "20"), batch("z", 10, "20", { receivedAt: new Date("2026-12-01") })];
  assert.deepEqual([...same].sort(byExpiry).map(({ _id }) => _id), ["z", "b", "c"]);
  assert.deepEqual([...same].reverse().sort(byExpiry).map(({ _id }) => _id), ["z", "b", "c"]);
});

test("batches that may not be used are left out", () => {
  const good = batch("good", 100, "20");
  for (const bad of [batch("x", 100, "10"), batch("x", 100, "12", { status: "QUARANTINED" }), batch("x", 100, "12", { status: "RECALLED" }), batch("x", 100, "12", { status: "ARCHIVED" }), batch("x", 100), batch("x", 100, "12", { unit: "ml" })]) {
    assert.deepEqual(chosen(plan(100, [bad, good])), [["good", 100]]);
    assert.equal(plan(101, [bad, good]).shortages[0].missingMilli, 1000);
  }
  assert.equal(blockOf(batch("x", 1, "10"), { until: new Date("2027-01-10T00:00:00Z") }), "EXPIRED", "The expiry moment itself is too late.");
  assert.equal(blockOf(batch("x", 1, "12"), { until: new Date("2027-01-13") }), "EXPIRED", "It must last until the delivery.");
  assert.equal(blockOf(batch("x", 1), { until: now }), "EXPIRY_UNKNOWN");
});

test("a missing date is accepted only for a confirmed non-expiring ingredient, after dated batches", () => {
  const nonExpiring = new Set(["paneer"]);
  assert.deepEqual(chosen(plan(150, [batch("none", 100), batch("dated", 100, "20")], { nonExpiring })), [["dated", 100], ["none", 50]]);
});

test("a selection that is short in one ingredient gets nothing", () => {
  const result = planAllocations([...need(100), { ingredient: "spinach", unit: "g", quantityMilli: 5000 }], [batch("a", 1000, "20")], { until: now });
  assert.deepEqual(result, { allocations: [], shortages: [{ ingredient: "spinach", missingMilli: 5000 }] });
});

/* ---------- Dates, states, and levels ---------- */

test("an expiry date lasts until midnight in India", () => {
  assert.equal(dayStart("2027-01-10").toISOString(), "2027-01-09T18:30:00.000Z");
  assert.equal(dayEnd("2027-01-10").toISOString(), "2027-01-10T18:30:00.000Z");
  assert.equal(dayOf(new Date("2027-01-09T18:29:59Z")), "2027-01-09");
  assert.equal(dayOf(new Date("2027-01-09T18:30:00Z")), "2027-01-10");
  assert.deepEqual(["2028-02-29", "2027-02-29", "2027-13-01", "27-01-01", "2027-1-1", ""].map(isDay), [true, false, false, false, false, false]);
});

test("final states have no way out, and a recalled batch never returns", () => {
  assert.deepEqual(Object.keys(reservationTransitions).sort(), [...reservationStates].sort());
  assert.deepEqual(Object.keys(batchTransitions).sort(), [...batchStatuses].sort());
  for (const state of ["RELEASED", "EXPIRED", "CONSUMED", "INVALIDATED"]) assert.deepEqual(reservationTransitions[state], []);
  assert.ok(!reservationTransitions.HELD.includes("CONSUMED"), "Stock leaves the shelf only after a commitment.");
  assert.ok(!batchTransitions.RECALLED.includes("AVAILABLE"));
});

test("stock levels use only thresholds that somebody set", () => {
  const limits = { lowStockMilli: 1_000_000, reorderMilli: 2_000_000 };
  assert.deepEqual([0, 600_000, 1_000_000, 1_500_000, 2_000_001].map((free) => stockLevel(free, limits)), ["OUT", "LOW", "LOW", "REORDER", "OK"]);
  assert.equal(stockLevel(1, {}), "OK");
});

/* ---------- Valuation ---------- */

test("cost is shared exactly, in whole paise, and unknown stays unknown", () => {
  assert.equal(shareOfCost(25_000, 500_000, 5_000_000), 2500);
  assert.equal(shareOfCost(100, 1, 3), 33);
  assert.equal(shareOfCost(100, 2, 3), 67);
  assert.equal(shareOfCost(1, 1, 2), 1, "Half a paisa rounds up.");
  assert.equal(shareOfCost(0, 1, 2), 0, "Free stock is known to cost nothing.");
  assert.equal(shareOfCost(undefined, 1, 2), null);
  assert.equal(shareOfCost(99_999_999_999, maxMilli, maxMilli), 99_999_999_999, "Large values do not lose digits.");
  assert.throws(() => shareOfCost(10.5, 1, 2), RangeError);
  assert.throws(() => shareOfCost(10, 1, 0), RangeError);
});

/* ---------- Models and forms ---------- */

const id = () => new mongoose.Types.ObjectId();
test("batches and movements refuse impossible numbers, and movements are permanent", async () => {
  const stored = { reference: "FB-1", ingredient: id(), operationId: "op", fingerprint: "a".repeat(64), unit: "g", receivedMilli: 1000, onHandMilli: 1000, receivedAt: new Date() };
  await new StockBatch(stored).validate();
  for (const change of [{ reservedMilli: 1001 }, { onHandMilli: -1 }, { onHandMilli: 0.5 }, { onHandMilli: NaN }, { unit: "kg" }, { unit: "pc", onHandMilli: 500 }, { expiresOn: "2027-02-30" }, { expiresOn: "2027-02-20" }, { costMinor: 1.5 }]) {
    await assert.rejects(new StockBatch({ ...stored, ...change }).validate(), { name: "ValidationError" }, JSON.stringify(change));
  }
  const movement = { type: "RECEIPT", ingredient: id(), batch: id(), unit: "g", onHandDeltaMilli: 5, reservedDeltaMilli: 0, onHandBeforeMilli: 0, onHandAfterMilli: 5, reservedBeforeMilli: 0, reservedAfterMilli: 0, operationId: "op", actor: id() };
  await new StockMovement(movement).validate();
  for (const change of [{ onHandAfterMilli: 6 }, { actor: undefined }, { reservedDeltaMilli: 6, reservedAfterMilli: 6 }, { type: "GIFT" }]) await assert.rejects(new StockMovement({ ...movement, ...change }).validate(), { name: "ValidationError" });
  for (const change of [() => StockMovement.updateOne({}, { reason: "x" }), () => StockMovement.deleteMany({}), () => StockMovement.findOneAndDelete({}), () => StockMovement.bulkWrite([{ deleteOne: { filter: {} } }])]) await assert.rejects(async () => change(), /permanent/);
});

test("stock forms accept only their own fields", () => {
  const receipt = { ingredientId: "a".repeat(24), quantity: 5, unit: "kg" };
  assert.ok(receiveBody.safeParse(receipt).success);
  for (const extra of [{ onHand: 5 }, { reservedMilli: 0 }, { createdBy: "a".repeat(24) }, { status: "AVAILABLE" }, { quantity: "5" }, { quantity: -1 }, { unit: "cup" }, { costMinor: 10.5 }, { expiresOn: "31-12-2027" }, { ingredientId: { $ne: null } }]) {
    assert.ok(!receiveBody.safeParse({ ...receipt, ...extra }).success, JSON.stringify(extra));
  }
  const adjust = { version: 0, type: "WASTE", quantity: 1, unit: "g", reason: "Bad" };
  assert.ok(!adjustBody.safeParse(adjust).success);
  assert.ok(adjustBody.safeParse({ ...adjust, wasteReason: "SPOILAGE" }).success);
  assert.ok(!adjustBody.safeParse({ ...adjust, type: "COUNT", wasteReason: "SPOILAGE" }).success);
  assert.ok(!batchQuery.safeParse({ sort: "costMinor" }).success);
  assert.ok(!movementQuery.safeParse({ from: "2027-02-01", to: "2027-01-01" }).success);
});
