import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { commerceTransaction } from "../src/config/commerce-transaction.js";
import { expireReservations, invalidateBlockedHolds } from "../src/services/hold-sweep.js";
import { startInventoryJobs, sweepInventory } from "../src/services/inventory-jobs.js";
import { migrateInventory } from "../src/services/inventory-migration.js";
import { seedInventory } from "../src/services/inventory-seed.js";
import {
  commitReservation, consumeReservation, expireReservation, reallocateReservation, releaseReservation, reserveInventory,
} from "../src/services/reservations.js";
import { adjustBatch, changeBatchStatus, receiveStock } from "../src/services/stock-batches.js";
import { checkStock } from "../src/services/stock-check.js";
import { inventorySummary, listAlerts, listStock } from "../src/services/stock-reads.js";
import { needsMongo, password, startApi } from "../test-support/api.js";
import { inDays, receive } from "../test-support/stock.js";

const quiet = { info() {}, warn() {}, error() {} };
const settle = async (work) => (await Promise.allSettled(work)).map(({ status, value, reason }) => status === "fulfilled" ? { ok: true, value } : { ok: false, code: reason.code, reason });

/** An empty database with one administrator. Every test ends with a full check of all balances. */
async function warehouse(t, name) {
  const api = await startApi(t, name);
  const { AuditEvent, Ingredient, InventoryReservation, MealKit, Recipe, StockBatch, StockMovement } = api.models;
  const admin = await api.account("stock-admin@example.test", { role: "ADMIN", name: "Stock Admin" });
  const context = { actor: admin.id };
  let count = 0;
  return {
    ...api, admin, context,
    ingredient: (fields = {}) => { count += 1; return Ingredient.create({ slug: `item-${count}`, name: `Item ${count}`, baseUnit: "g", ...fields }); },
    /** A published one-person kit from [ingredient, amount] pairs. */
    async meal(...lines) {
      count += 1;
      const recipe = await Recipe.create({
        slug: `recipe-${count}`, name: `Recipe ${count}`, servings: 1, ingredients: lines.map(([ingredient, amount]) => ({ ingredient: ingredient._id, amount, unit: ingredient.baseUnit })), steps: [{ text: "Cook it." }], cookMinutes: 10, spiceLevel: 1,
      });
      return MealKit.create({ slug: `kit-${count}`, name: `Kit ${count}`, recipe: recipe._id, status: "published", configurations: [1, 2].map((servings) => ({ sku: `KIT-${count}-${servings}`, label: `For ${servings}`, servings, priceMinor: 10_000 })) });
    },
    stock: (ingredient, quantity, options) => receive(ingredient.id, quantity, { actor: admin.id, ...options }),
    reserve: (kits, { operationId = randomUUID(), ttlSeconds = 600, session, ...options } = {}) => reserveInventory({
      operationId, service: "test", selections: [kits].flat().map((kit) => ({ quantity: 1, ...(kit.mealKit ? kit : { mealKit: kit.id, sku: kit.configurations[0].sku }) })), ttlSeconds, ...options,
    }, {}, session).then(({ reservation, replayed }) => Object.assign(reservation, { replayed })),
    async balance(id) {
      const { onHandMilli, reservedMilli } = await StockBatch.findById(id).lean();
      return [onHandMilli / 1000, reservedMilli / 1000];
    },
    state: async (reservation) => (await InventoryReservation.findById(reservation.id).lean()).state,
    overdue: (reservation) => InventoryReservation.collection.updateOne({ _id: reservation._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } }),
    expired: (id) => StockBatch.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { $set: { expiresOn: inDays(-1), expiresAt: new Date(Date.now() - 1000) } }),
    change: async (id, action, fields) => action(id, { key: randomUUID(), version: (await StockBatch.findById(id).lean()).__v, reason: "Test", ...fields }, context),
    movements: (filter = {}) => StockMovement.find(filter).sort({ _id: 1 }).lean(),
    counts: async () => [await StockBatch.countDocuments(), await StockMovement.countDocuments(), await InventoryReservation.countDocuments(), await AuditEvent.countDocuments()],
    /** Reserved within stock, never negative, and equal to the ledger and to the open reservations. */
    async sound() {
      const result = await checkStock();
      assert.deepEqual(result.errors, []);
      return result;
    },
  };
}

test("stock enters, changes, and is corrected in complete transactions", needsMongo, async (t) => {
  const { models, admin, context, ...shop } = await warehouse(t, "stock");
  const { AuditEvent, StockBatch, StockMovement } = models;
  const paneer = await shop.ingredient({ name: "Paneer", lowStockMilli: 500_000, expiryWarningDays: 5 });
  const receipt = { ingredientId: paneer.id, quantity: 1.25, unit: "kg", costMinor: 50_000, lotNumber: "LOT-1", expiresOn: inDays(20) };

  await t.test("a receipt saves the batch, the movement, and the audit record together", async (t) => {
    const key = randomUUID();
    const { id } = await receiveStock({ key, ...receipt }, context);
    assert.deepEqual(await shop.balance(id), [1250, 0]);
    const [movement, ...others] = await shop.movements({ batch: id });
    assert.equal(others.length, 0);
    assert.deepEqual([movement.type, movement.onHandDeltaMilli, movement.onHandBeforeMilli, movement.onHandAfterMilli, String(movement.actor)], ["RECEIPT", 1_250_000, 0, 1_250_000, admin.id]);
    assert.equal(await AuditEvent.countDocuments({ type: "STOCK_RECEIVED", resource: id }), 1);

    // The same request again changes nothing. The same key for something else is refused.
    assert.deepEqual(await receiveStock({ key, ...receipt }, context), { id, replayed: true });
    await assert.rejects(receiveStock({ key, ...receipt, quantity: 2 }, context), { code: "IDEMPOTENCY_CONFLICT" });
    const twins = randomUUID();
    const replies = await Promise.all(Array.from({ length: 5 }, () => receiveStock({ key: twins, ...receipt }, context)));
    assert.equal(new Set(replies.map((reply) => reply.id)).size, 1, "Five clicks at the same time are one delivery.");
    assert.equal(replies.filter(({ replayed }) => !replayed).length, 1);
    assert.equal(await StockBatch.countDocuments(), 2, "Two deliveries may carry the same lot number.");

    // A failure while the movement is written takes the batch back as well.
    const before = await shop.counts();
    const broken = t.mock.method(StockMovement, "create", async () => { throw new Error("Disk full"); });
    await assert.rejects(receiveStock({ key: randomUUID(), ...receipt }, context), /Disk full/);
    broken.mock.restore();
    assert.deepEqual(await shop.counts(), before);
  });

  await t.test("a receipt with wrong facts is refused with the field name", async () => {
    const before = await shop.counts();
    for (const [change, field] of [
      [{ unit: "l" }, "unit"], [{ quantity: 0 }, "quantity"], [{ quantity: 0.0000001 }, "quantity"], [{ expiresOn: undefined }, "expiresOn"], [{ expiresOn: inDays(-1) }, "expiresOn"],
      [{ receivedOn: inDays(1) }, "receivedOn"], [{ manufacturedOn: inDays(1) }, "manufacturedOn"], [{ supplierId: "a".repeat(24) }, "supplierId"], [{ ingredientId: "a".repeat(24) }, "ingredientId"],
    ]) await assert.rejects(receiveStock({ key: randomUUID(), ...receipt, ...change }, context), ({ status, details }) => status === 422 && details[0].field === `body.${field}`, field);
    assert.deepEqual(await shop.counts(), before);
  });

  await t.test("adjustments and waste keep before, after, reason, and cost", async () => {
    const id = await shop.stock(paneer, 1000, { costMinor: 30_000 });
    await shop.change(id, adjustBatch, { type: "COUNT", quantity: 0.9, unit: "kg", reason: "Counted twice" });
    await shop.change(id, adjustBatch, { type: "FOUND", quantity: 50, unit: "g" });
    await shop.change(id, adjustBatch, { type: "WASTE", wasteReason: "SPOILAGE", quantity: 100, unit: "g" });
    assert.deepEqual(await shop.balance(id), [850, 0]);
    const [, count, found, waste] = await shop.movements({ batch: id });
    assert.deepEqual([count.type, count.onHandBeforeMilli, count.onHandAfterMilli, count.reason], ["NEGATIVE_ADJUSTMENT", 1_000_000, 900_000, "Counted by hand: Counted twice"]);
    assert.deepEqual([found.type, waste.type, waste.wasteReason, waste.wasteCostMinor], ["POSITIVE_ADJUSTMENT", "WASTE", "SPOILAGE", 3000]);
    await assert.rejects(shop.change(id, adjustBatch, { type: "MISSING", quantity: 851, unit: "g" }), { status: 422 });
    const unpriced = await shop.stock(paneer, 100);
    await shop.change(unpriced, adjustBatch, { type: "WASTE", wasteReason: "EXPIRED", quantity: 10, unit: "g" });
    assert.equal((await shop.movements({ batch: unpriced }))[1].wasteCostMinor, undefined, "An unknown cost is not zero.");
    const { waste: total, value } = await inventorySummary();
    assert.deepEqual([total.records, total.knownMinor, total.withoutCost], [2, 3000, 1]);
    // 50,000 twice, and 850 of 1000 grams for 30,000.
    assert.deepEqual(value.physical, { knownMinor: 125_500, batches: 4, withoutCost: 1, complete: false });
  });

  await t.test("of several adjustments at the same time only the first one counts", async () => {
    const id = await shop.stock(paneer, 100);
    const { __v: version } = await StockBatch.findById(id).lean();
    const results = await settle([10, 20, 30, 40].map((quantity) => adjustBatch(id, { key: randomUUID(), version, type: "MISSING", quantity, unit: "g", reason: "Counted" }, context)));
    assert.equal(results.filter(({ ok }) => ok).length, 1);
    assert.ok(results.filter(({ ok }) => !ok).every(({ code }) => code === "BATCH_CHANGED"));
    assert.equal((await shop.movements({ batch: id })).length, 2);
    const key = randomUUID(), again = { key, version: version + 1, type: "FOUND", quantity: 5, unit: "g", reason: "Found" };
    const [free] = await shop.balance(id);
    await Promise.all([1, 2, 3].map(() => adjustBatch(id, again, context)));
    assert.deepEqual(await shop.balance(id), [free + 5, 0], "One operation sent three times counts once.");
  });

  await t.test("a direct write to the ledger or to history is refused", async () => {
    const [movement] = await shop.movements();
    await assert.rejects(StockMovement.updateOne({ _id: movement._id }, { reason: "Changed" }), /permanent/);
    await assert.rejects(StockMovement.deleteOne({ _id: movement._id }), /permanent/);
  });

  await t.test("alerts open once, follow the stock, and close", async () => {
    const open = async (type) => (await listAlerts({ state: "OPEN", type, page: 1, limit: 50 })).data;
    const spice = await shop.ingredient({ name: "Spice", lowStockMilli: 100_000, expiryWarningDays: 5 });
    const old = await shop.stock(spice, 60, { days: 3 });
    const mine = async (type) => (await open(type)).filter(({ ingredient }) => ingredient.id === spice.id);
    assert.deepEqual((await mine("LOW_STOCK")).map(({ quantity, threshold, state }) => [quantity, threshold, state]), [[60, 100, "ACTIVE"]]);
    assert.deepEqual((await mine("NEAR_EXPIRY")).map(({ batch }) => batch.id), [old]);
    await Promise.all([1, 2, 3].map(() => sweepInventory(quiet)));
    assert.equal((await mine("LOW_STOCK")).length, 1);
    await shop.stock(spice, 500);
    assert.deepEqual(await mine("LOW_STOCK"), []);
    await shop.expired(old);
    await sweepInventory(quiet);
    assert.deepEqual([(await mine("NEAR_EXPIRY")).length, (await mine("EXPIRED")).length], [0, 1]);
    assert.equal((await listStock({ q: "spice", page: 1, limit: 10 })).data[0].available, 500, "Expired stock is on hand but not available.");
    await shop.change(old, adjustBatch, { type: "WASTE", wasteReason: "EXPIRED", quantity: 60, unit: "g" });
    assert.deepEqual(await mine("EXPIRED"), []);
  });
  await shop.sound();
});

test("reservations follow expiry dates and take everything or nothing", needsMongo, async (t) => {
  const { models, context, ...shop } = await warehouse(t, "reserve");
  const { InventoryReservation, StockMovement } = models;

  await t.test("the earliest expiry is used first, across batches and shared by several kits", async () => {
    const paneer = await shop.ingredient(), spinach = await shop.ingredient();
    const palak = await shop.meal([paneer, 300], [spinach, 100]), masala = await shop.meal([paneer, 400]);
    const late = await shop.stock(paneer, 2000, { days: 30 }), early = await shop.stock(paneer, 500, { days: 10 }), greens = await shop.stock(spinach, 1000);
    const hold = await shop.reserve([palak, { mealKit: masala.id, sku: masala.configurations[1].sku }]);
    assert.deepEqual(hold.requirements.map(({ ingredient, quantityMilli }) => [String(ingredient), quantityMilli]).sort(), [[paneer.id, 1_100_000], [spinach.id, 100_000]].sort());
    assert.deepEqual([await shop.balance(early), await shop.balance(late), await shop.balance(greens)], [[500, 500], [2000, 600], [1000, 100]]);
    assert.deepEqual([hold.state, hold.history.length, hold.allocations.length], ["HELD", 1, 3]);
    assert.deepEqual((await shop.movements({ reservation: hold._id })).map(({ type, onHandDeltaMilli }) => [type, onHandDeltaMilli]), Array(3).fill(["RESERVATION", 0]));
  });

  await t.test("expired, blocked, undated, and too short-lived batches are never used", async () => {
    const milk = await shop.ingredient(), kit = await shop.meal([milk, 100]);
    const old = await shop.stock(milk, 100), held = await shop.stock(milk, 100), recalled = await shop.stock(milk, 100), short = await shop.stock(milk, 100, { days: 2 });
    await shop.expired(old);
    await shop.change(held, changeBatchStatus, { status: "QUARANTINED" });
    await shop.change(recalled, changeBatchStatus, { status: "RECALLED" });
    await assert.rejects(shop.reserve(kit, { neededUntil: new Date(Date.now() + 5 * 86_400_000) }), { code: "STOCK_UNAVAILABLE" });
    assert.equal(String((await shop.reserve(kit)).allocations[0].batch), short);
    await assert.rejects(shop.reserve(kit), { code: "STOCK_UNAVAILABLE" });
    await assert.rejects(shop.change(recalled, changeBatchStatus, { status: "AVAILABLE" }), { code: "INVALID_BATCH_STATUS" });
    await assert.rejects(shop.change(old, changeBatchStatus, { status: "QUARANTINED" }).then(() => shop.change(old, changeBatchStatus, { status: "AVAILABLE" })), { code: "INVALID_BATCH_STATUS" });
  });

  await t.test("a shortage of one ingredient reserves nothing at all", async () => {
    const rice = await shop.ingredient(), saffron = await shop.ingredient(), kit = await shop.meal([rice, 100], [saffron, 5]);
    const bag = await shop.stock(rice, 1000), jar = await shop.stock(saffron, 4);
    const before = await shop.counts();
    await assert.rejects(shop.reserve(kit), { code: "STOCK_UNAVAILABLE" });
    assert.deepEqual([await shop.counts(), await shop.balance(bag), await shop.balance(jar)], [before, [1000, 0], [4, 0]]);
  });

  await t.test("a failure after an early batch update rolls the whole reservation back", async (t) => {
    const oil = await shop.ingredient(), salt = await shop.ingredient(), kit = await shop.meal([oil, 150], [salt, 10]);
    const batches = [await shop.stock(oil, 100, { days: 10 }), await shop.stock(oil, 100, { days: 20 }), await shop.stock(salt, 100)];
    const before = await shop.counts();
    const real = StockMovement.create.bind(StockMovement);
    let written = 0;
    const broken = t.mock.method(StockMovement, "create", (...args) => { written += 1; if (written === 3) throw new Error("Connection lost"); return real(...args); });
    await assert.rejects(shop.reserve(kit), /Connection lost/);
    broken.mock.restore();
    assert.equal(written, 3, "Two batches were already changed inside the transaction.");
    // The same inside the transaction of a caller that fails later, such as checkout.
    await assert.rejects(commerceTransaction(async (session) => { await shop.reserve(kit, { session }); throw new Error("Order failed"); }), /Order failed/);
    assert.deepEqual(await shop.counts(), before);
    for (const id of batches) assert.deepEqual(await shop.balance(id), [100, 0]);
  });

  await t.test("the same operation is one reservation, also when it is sent at the same time", async () => {
    const dal = await shop.ingredient(), kit = await shop.meal([dal, 100]), bag = await shop.stock(dal, 1000);
    const operationId = randomUUID();
    const replies = await Promise.all(Array.from({ length: 6 }, () => shop.reserve(kit, { operationId })));
    assert.equal(new Set(replies.map(({ id }) => id)).size, 1);
    assert.equal(replies.filter(({ replayed }) => !replayed).length, 1);
    assert.deepEqual(await shop.balance(bag), [1000, 100]);
    await assert.rejects(shop.reserve({ mealKit: kit.id, sku: kit.configurations[0].sku, quantity: 2 }, { operationId }), { code: "IDEMPOTENCY_CONFLICT" });
  });

  await t.test("a kit with missing ingredient facts cannot be reserved", async () => {
    const { AddOn, MealKit } = models;
    const base = await shop.ingredient(), kit = await shop.meal([base, 100]);
    await shop.stock(base, 1000);
    const extra = await AddOn.create({ slug: "mystery-dip", name: "Mystery dip", priceMinor: 100 });
    await MealKit.updateOne({ _id: kit._id }, { $set: { addOns: [{ addOn: extra._id, variants: [] }] } });
    await assert.rejects(shop.reserve({ mealKit: kit.id, sku: kit.configurations[0].sku, addOns: [{ code: "mystery-dip", quantity: 1 }] }), { code: "STOCK_UNKNOWN" });
    await assert.rejects(shop.reserve({ mealKit: kit.id, sku: "NO-SUCH-SIZE" }), { code: "STOCK_UNAVAILABLE" });
  });
  assert.equal(await InventoryReservation.countDocuments({ state: { $ne: "HELD" } }), 0);
  await shop.sound();
});

test("simultaneous reservations never oversell", needsMongo, async (t) => {
  const { models, context, ...shop } = await warehouse(t, "oversell");
  const { InventoryReservation, StockBatch } = models;

  await t.test("two requests for 700 g of 1000 g: one succeeds", async () => {
    for (let round = 0; round < 10; round += 1) {
      const paneer = await shop.ingredient(), kit = await shop.meal([paneer, 700]), batch = await shop.stock(paneer, 1000);
      const results = await settle([shop.reserve(kit), shop.reserve(kit)]);
      assert.deepEqual(results.map(({ ok, code }) => ok ? "RESERVED" : code).sort(), ["RESERVED", "STOCK_UNAVAILABLE"]);
      assert.deepEqual(await shop.balance(batch), [1000, 700]);
      assert.deepEqual((await shop.movements({ batch })).map(({ type }) => type), ["RECEIPT", "RESERVATION"]);
      assert.equal(await InventoryReservation.countDocuments({ "requirements.ingredient": paneer._id }), 1);
    }
  });

  await t.test("thirty requests over several ingredients and batches get exactly what there is", async (t) => {
    const paneer = await shop.ingredient(), spinach = await shop.ingredient(), cream = await shop.ingredient();
    const palak = await shop.meal([paneer, 200], [spinach, 100]), masala = await shop.meal([cream, 50], [paneer, 200]);
    // Enough paneer for 12 kits, in batches that do not divide evenly.
    for (const [quantity, days] of [[500, 5], [700, 6], [450, 7], [750, 8]]) await shop.stock(paneer, quantity, { days });
    for (const days of [5, 9]) { await shop.stock(spinach, 2000, { days }); await shop.stock(cream, 1000, { days }); }
    const started = performance.now();
    const results = await settle(Array.from({ length: 30 }, (_, index) => shop.reserve(index % 2 ? palak : masala)));
    const won = results.filter(({ ok }) => ok).length, lost = results.filter(({ ok }) => !ok);
    t.diagnostic(`30 simultaneous reservations: ${won} reserved, ${lost.length} refused (${[...new Set(lost.map(({ code }) => code))]}), ${Math.round(performance.now() - started)} ms`);
    assert.equal(won, 12);
    assert.ok(lost.every(({ code }) => code === "STOCK_UNAVAILABLE"), JSON.stringify(lost.map(({ code, reason }) => code ?? reason.message)));
    const [{ onHand, reserved }] = await StockBatch.aggregate([{ $match: { ingredient: paneer._id } }, { $group: { _id: null, onHand: { $sum: "$onHandMilli" }, reserved: { $sum: "$reservedMilli" } } }]);
    assert.deepEqual([onHand, reserved], [2_400_000, 2_400_000]);
  });

  await t.test("reservations, adjustments, and quarantine at the same time stay consistent", async () => {
    const egg = await shop.ingredient({ baseUnit: "pc" }), kit = await shop.meal([egg, 3]);
    const first = await shop.stock(egg, 30, { days: 5 }), second = await shop.stock(egg, 30, { days: 9 });
    const results = await settle([
      ...Array.from({ length: 12 }, () => shop.reserve(kit)), shop.change(first, adjustBatch, { type: "DAMAGED", quantity: 6, unit: "pc" }), shop.change(second, changeBatchStatus, { status: "QUARANTINED" }),
    ]);
    assert.ok(results.filter(({ ok }) => !ok).every(({ code }) => ["STOCK_UNAVAILABLE", "BATCH_CHANGED", "STOCK_RESERVED"].includes(code)), JSON.stringify(results.map(({ code }) => code)));
    await sweepInventory(quiet);
    for (const id of [first, second]) {
      const [onHand, reserved] = await shop.balance(id);
      assert.ok(reserved >= 0 && reserved <= onHand);
    }
  });
  await shop.sound();
});

test("reservations end exactly once", needsMongo, async (t) => {
  const { models, context, ...shop } = await warehouse(t, "lifecycle");
  const { AuditEvent, InventoryReservation } = models;
  const rice = await shop.ingredient(), kit = await shop.meal([rice, 100]);
  const op = () => ({ operationId: randomUUID() });
  const fresh = async (quantity = 1000, days = 30) => {
    for (const { _id, onHandMilli, reservedMilli } of await models.StockBatch.find({ onHandMilli: { $gt: 0 }, ingredient: rice._id }).lean()) {
      if (!reservedMilli) await shop.change(_id, adjustBatch, { type: "COUNT", quantity: 0, unit: "g" }); else assert.ok(onHandMilli);
    }
    return shop.stock(rice, quantity, { days });
  };

  await t.test("release gives the stock back once", async () => {
    const batch = await fresh(), hold = await shop.reserve(kit);
    const replies = await Promise.all([1, 2, 3].map(() => releaseReservation(hold.id, op(), context)));
    assert.equal(replies.filter(({ replayed }) => !replayed).length, 1);
    assert.deepEqual([await shop.balance(batch), await shop.state(hold)], [[1000, 0], "RELEASED"]);
    await assert.rejects(commitReservation(hold.id, op(), context), { code: "RESERVATION_CLOSED" });
    await assert.rejects(consumeReservation(hold.id, op(), context), { code: "RESERVATION_CLOSED" });
  });

  await t.test("commitment keeps the stock on the shelf, and consumption takes it once", async () => {
    const batch = await fresh(), hold = await shop.reserve(kit), commit = op(), consume = op();
    await assert.rejects(consumeReservation(hold.id, op(), context), { code: "RESERVATION_CLOSED" }, "A hold is not packed.");
    await commitReservation(hold.id, commit, context);
    assert.equal((await commitReservation(hold.id, commit, context)).replayed, true);
    assert.deepEqual(await shop.balance(batch), [1000, 100]);
    await shop.overdue(hold);
    await sweepInventory(quiet);
    assert.equal(await shop.state(hold), "COMMITTED", "Committed stock does not run out of time.");
    const replies = await settle([consume, consume, consume].map((operation) => consumeReservation(hold.id, operation, context)));
    assert.ok(replies.every(({ ok }) => ok));
    await assert.rejects(consumeReservation(hold.id, op(), context), { code: "RESERVATION_CLOSED" });
    await assert.rejects(releaseReservation(hold.id, op(), context), { code: "RESERVATION_CLOSED" });
    assert.deepEqual(await shop.balance(batch), [900, 0]);
    assert.deepEqual((await shop.movements({ reservation: hold._id })).map(({ type }) => type), ["RESERVATION", "CONSUMPTION"]);
    assert.deepEqual((await AuditEvent.find({ resource: hold._id }).sort({ _id: 1 }).lean()).map(({ type }) => type), ["RESERVATION_CREATED", "RESERVATION_COMMITTED", "RESERVATION_CONSUMED"]);
  });

  await t.test("release and consumption at the same time: one wins", async () => {
    const batch = await fresh(5000);
    let consumed = 0;
    for (let round = 0; round < 8; round += 1) {
      const hold = await shop.reserve(kit);
      await commitReservation(hold.id, op(), context);
      const results = await settle([releaseReservation(hold.id, op(), context), consumeReservation(hold.id, op(), context)]);
      assert.equal(results.filter(({ ok }) => ok).length, 1);
      const state = await shop.state(hold);
      assert.equal(state, results[0].ok ? "RELEASED" : "CONSUMED");
      if (state === "CONSUMED") consumed += 1;
      assert.deepEqual(await shop.balance(batch), [5000 - consumed * 100, 0]);
    }
  });

  await t.test("overdue holds end once with several workers, and commitment then fails", async () => {
    const batch = await fresh(2000);
    const holds = [];
    for (let index = 0; index < 8; index += 1) holds.push(await shop.reserve(kit));
    const active = await shop.reserve(kit);
    await Promise.all(holds.map(shop.overdue));
    await assert.rejects(commitReservation(holds[0].id, op(), context), { code: "RESERVATION_EXPIRED" });
    const ended = await Promise.all([1, 2, 3, 4].map(() => expireReservations()));
    assert.equal(ended.reduce((sum, count) => sum + count, 0), 8);
    assert.deepEqual(await shop.balance(batch), [2000, 100], "The hold with time left stays.");
    assert.deepEqual(new Set(await Promise.all(holds.map(shop.state))), new Set(["EXPIRED"]));
    assert.equal((await shop.movements({ batch, type: "RELEASE" })).length, 8);
    assert.equal((await expireReservation(active.id)).replayed, true);
    await releaseReservation(active.id, op(), context);
    // Commitment and expiry of the same hold.
    const race = await shop.reserve(kit, { ttlSeconds: 0.05 });
    await Promise.allSettled([commitReservation(race.id, op(), context), new Promise((resolve) => { setTimeout(resolve, 50); }).then(() => expireReservation(race.id))]);
    await expireReservations({ now: new Date(Date.now() + 1000) });
    const state = await shop.state(race);
    assert.ok(["COMMITTED", "EXPIRED"].includes(state));
    assert.deepEqual(await shop.balance(batch), [2000, state === "COMMITTED" ? 100 : 0]);
  });

  await t.test("a worker that stopped is replaced without losing a hold", async () => {
    const batch = await shop.stock(rice, 1000, { days: 3 });
    const holds = [await shop.reserve(kit), await shop.reserve(kit)];
    await Promise.all(holds.map(shop.overdue));
    // The first worker fails before it saves anything.
    let failures = 0;
    const real = InventoryReservation.findById;
    InventoryReservation.findById = () => { throw Object.assign(new Error("Process stopped"), { name: "MongoNetworkError" }); };
    try { await expireReservations({ onError: () => { failures += 1; } }); } finally { InventoryReservation.findById = real; }
    assert.deepEqual([failures, await shop.balance(batch)], [2, [1000, 200]]);
    // A new process finds the same work in the database.
    const stop = startInventoryJobs({ logger: quiet, seconds: 3600 });
    await stop();
    assert.deepEqual([await shop.balance(batch), await Promise.all(holds.map(shop.state))], [[1000, 0], ["EXPIRED", "EXPIRED"]]);
  });

  await t.test("quarantine ends holds, blocks committed stock, and needs a decision", async () => {
    const batch = await fresh(1000, 10), spare = await shop.stock(rice, 1000, { days: 20 });
    const hold = await shop.reserve(kit), order = await shop.reserve(kit);
    await commitReservation(order.id, op(), context);
    await assert.rejects(shop.change(batch, adjustBatch, { type: "COUNT", quantity: 100, unit: "g" }), { code: "STOCK_RESERVED" });
    await shop.change(batch, changeBatchStatus, { status: "QUARANTINED" });
    assert.deepEqual([await shop.state(hold), await shop.state(order), await shop.balance(batch)], ["INVALIDATED", "COMMITTED", [1000, 100]], "Promised stock is not removed silently.");
    await assert.rejects(consumeReservation(order.id, op(), context), { code: "BATCH_BLOCKED" });
    assert.equal((await inventorySummary()).reservations.needAttention, 1);
    const move = op();
    await reallocateReservation(order.id, move, context);
    assert.equal((await reallocateReservation(order.id, move, context)).replayed, true);
    assert.deepEqual([await shop.balance(batch), await shop.balance(spare)], [[1000, 0], [1000, 100]]);
    await consumeReservation(order.id, op(), context);
    assert.deepEqual(await shop.balance(spare), [900, 0]);
  });

  await t.test("a hold on blocked stock cannot be committed, also when the clean-up did not run", async () => {
    const batch = await fresh(1000, 5);
    const hold = await shop.reserve(kit);
    assert.equal(String(hold.allocations[0].batch), batch);
    await models.StockBatch.updateOne({ _id: batch }, { $set: { status: "RECALLED" } });
    await assert.rejects(commitReservation(hold.id, op(), context), { code: "BATCH_BLOCKED" });
    assert.equal(await invalidateBlockedHolds(), 1);
    assert.deepEqual([await shop.state(hold), await shop.balance(batch)], ["INVALIDATED", [1000, 0]]);
  });

  await t.test("other stock is all or nothing as well", async () => {
    await Promise.all((await models.StockBatch.find({ status: "AVAILABLE", onHandMilli: { $gt: 0 } }).lean()).map(({ _id }) => shop.change(_id, changeBatchStatus, { status: "QUARANTINED" })));
    const batch = await shop.stock(rice, 100, { days: 5 }), order = await shop.reserve(kit);
    await commitReservation(order.id, op(), context);
    await assert.rejects(reallocateReservation(order.id, op(), context), { code: "RESERVATION_NOT_BLOCKED" });
    await shop.change(batch, changeBatchStatus, { status: "RECALLED" });
    await shop.stock(rice, 99);
    await assert.rejects(reallocateReservation(order.id, op(), context), { code: "STOCK_UNAVAILABLE" });
    assert.deepEqual([await shop.state(order), await shop.balance(batch)], ["COMMITTED", [100, 100]]);
    await releaseReservation(order.id, op(), context);
    assert.deepEqual(await shop.balance(batch), [100, 0]);
  });
  await shop.sound();
});

test("the stock check reports differences and repairs nothing", needsMongo, async (t) => {
  const { models, ...shop } = await warehouse(t, "check");
  const rice = await shop.ingredient(), batch = await shop.stock(rice, 1000), kit = await shop.meal([rice, 100]);
  const hold = await shop.reserve(kit);
  assert.equal((await shop.sound()).openReservations, 1);
  const codes = async () => (await checkStock()).errors.map(({ code }) => code).sort();
  await models.StockBatch.collection.updateOne({ reference: { $exists: true } }, { $inc: { onHandMilli: 5000, reservedMilli: 7 } });
  assert.deepEqual(await codes(), ["LEDGER_DIFFERS", "LEDGER_RESERVED_DIFFERS", "RESERVATIONS_DIFFER"]);
  assert.deepEqual(await shop.balance(batch), [1005, 100.007], "The numbers are still wrong, for a person to look at.");
  await models.StockBatch.collection.updateOne({}, { $inc: { onHandMilli: -5000, reservedMilli: -7 } });
  await models.InventoryReservation.collection.updateOne({ _id: hold._id }, { $set: { state: "RELEASED" } });
  assert.deepEqual(await codes(), ["RESERVATIONS_DIFFER"]);
  await models.InventoryReservation.collection.updateOne({ _id: hold._id }, { $set: { state: "HELD" } });
  await shop.sound();
});

test("the inventory API is for administrators, and public replies give no numbers", needsMongo, async (t) => {
  const { models, admin: owner, ...shop } = await warehouse(t, "stock_api");
  const { AuditEvent, StockBatch } = models;
  const paneer = await shop.ingredient({ name: "Paneer" }), kit = await shop.meal([paneer, 250]);
  await shop.account("customer@example.test");
  await shop.account("rider@example.test", { role: "DELIVERY_AGENT" });
  const admin = await shop.login("stock-admin@example.test", { secret: password });
  const stockChange = (client, path, body, key = randomUUID()) => client.send("POST", `/admin/inventory${path}`, body, { "Idempotency-Key": key });
  const receipt = { ingredientId: paneer.id, quantity: 500, unit: "g", costMinor: 12_345, lotNumber: "SECRET-LOT", expiresOn: inDays(9) };

  await t.test("customers, riders, and guests are refused everywhere", async () => {
    for (const email of ["customer@example.test", "rider@example.test"]) {
      const client = await shop.login(email);
      for (const path of ["/summary", "/check", "/ingredients", "/batches", "/movements", "/reservations", "/alerts"]) assert.equal((await client.request(`/admin/inventory${path}`)).status, 403, path);
      assert.equal((await client.request("/admin/suppliers")).status, 403);
      assert.equal((await stockChange(client, "/batches", receipt)).status, 403);
    }
    assert.equal(await StockBatch.countDocuments(), 0);
  });

  await t.test("the operator comes from the session, and errors name the field", async () => {
    const key = randomUUID();
    const [one, two] = await Promise.all([stockChange(admin, "/batches", receipt, key), stockChange(admin, "/batches", receipt, key)]);
    assert.deepEqual([one.status, two.status].sort(), [200, 201]);
    assert.equal(one.data.id, two.data.id);
    const event = await AuditEvent.findOne({ type: "STOCK_RECEIVED" }).lean();
    assert.deepEqual([String(event.actor), event.operationId], [owner.id, `admin:${key}`]);
    assert.equal((await stockChange(admin, "/batches", { ...receipt, actor: "a".repeat(24) })).status, 422);
    const refused = await stockChange(admin, "/batches", { ...receipt, unit: "l" });
    assert.deepEqual([refused.status, refused.error.details[0].field], [422, "body.unit"]);
    const stale = await stockChange(admin, `/batches/${one.data.id}/adjust`, { version: 9, type: "COUNT", quantity: 1, unit: "g", reason: "Old page" });
    assert.deepEqual([stale.status, stale.error.code], [409, "BATCH_CHANGED"]);
    assert.equal((await admin.request("/admin/inventory/batches", { method: "POST", body: receipt, headers: { "Idempotency-Key": randomUUID() } })).status, 403, "It needs a CSRF token.");
    assert.equal((await admin.request("/admin/inventory/batches")).headers.get("cache-control"), "no-store");
  });

  await t.test("customers learn what they can order and nothing about the warehouse", async () => {
    const [small, large] = kit.configurations.map(({ sku }) => sku);
    const visitor = await shop.login("customer@example.test");
    const ask = async (variantId, quantity) => { const { data } = await visitor.post(`/products/${kit.slug}/availability`, { variantId, quantity, addOns: [] }); return [data.state, data.reason]; };
    assert.deepEqual([await ask(small, 2), await ask(small, 3), await ask(large, 1)], [["AVAILABLE", undefined], ["UNAVAILABLE", "QUANTITY"], ["AVAILABLE", undefined]]);
    const before = await shop.counts();
    const { productRevision } = await visitor.request(`/products/${kit.slug}`).then(({ data }) => ({ productRevision: data.revision }));
    const pages = await Promise.all([visitor.request("/products"), visitor.request(`/products/${kit.slug}`), visitor.post(`/products/${kit.slug}/availability`, { variantId: small, quantity: 1, addOns: [] }), visitor.post(`/products/${kit.slug}/quote`, { variantId: small, quantity: 1, addOns: [], productRevision })]);
    for (const { status, body } of pages) {
      assert.equal(status, 200, body);
      for (const secret of ["SECRET-LOT", "12345", "onHand", "reserved", "batch", "supplier", "costMinor", "FB-"]) assert.ok(!body.includes(secret), secret);
    }
    assert.deepEqual(await shop.counts(), before, "Looking never reserves.");
    assert.equal((await visitor.post("/admin/inventory/reservations", {})).status, 403);
  });

  await t.test("a supplier keeps its history when it is archived", async () => {
    const { data: supplier } = await admin.post("/admin/suppliers", { slug: "test-dairy", name: "Test dairy", ingredientIds: [paneer.id] });
    const { data: batch } = await stockChange(admin, "/batches", { ...receipt, supplierId: supplier.id });
    const { data: archived, status } = await admin.send("DELETE", `/admin/suppliers/${supplier.id}`, { version: supplier.version });
    assert.equal(status, 200, JSON.stringify(archived));
    assert.equal((await admin.request(`/admin/inventory/batches?supplier=${supplier.id}`)).data[0].supplier.name, "Test dairy");
    const refused = await stockChange(admin, "/batches", { ...receipt, supplierId: supplier.id });
    assert.equal(refused.error.details[0].field, "body.supplierId");
    assert.ok(batch.id);
  });
  await shop.sound();
});

test("the migration keeps the old counts, and sample stock never overwrites real stock", needsMongo, async (t) => {
  const { models, admin, ...shop } = await warehouse(t, "stock_setup");
  const { MealKit, StockBatch } = models;
  const rice = await shop.ingredient(), egg = await shop.ingredient({ baseUnit: "pc" }), kit = await shop.meal([rice, 100]);
  await MealKit.collection.updateOne({ _id: kit._id }, { $set: { available: true, "configurations.0.stockQuantity": 12 } });
  assert.deepEqual((await migrateInventory()).products, [{ slug: kit.slug, counts: [{ sku: kit.configurations[0].sku, stockQuantity: 12 }] }]);
  assert.equal((await MealKit.collection.findOne({ _id: kit._id })).available, true, "A dry run changes nothing.");
  await migrateInventory({ apply: true });
  assert.deepEqual((await migrateInventory({ apply: true })).products, []);
  const stored = await MealKit.collection.findOne({ _id: kit._id });
  assert.ok(!("available" in stored) && !("stockQuantity" in stored.configurations[0]));
  assert.deepEqual((await mongoose.connection.db.collection("legacystockcounts").findOne()).counts, [{ sku: kit.configurations[0].sku, stockQuantity: 12 }]);
  assert.equal(await StockBatch.countDocuments(), 0, "Old kit counts never become ingredient stock.");

  const real = await shop.stock(rice, 700);
  assert.deepEqual(await seedInventory({ dryRun: true }), { created: 2, existing: 0 });
  assert.deepEqual(await seedInventory(), { created: 2, existing: 0 });
  const sample = await StockBatch.findOne({ ingredient: egg._id, lotNumber: "SAMPLE" }).lean();
  await shop.change(sample._id, adjustBatch, { type: "COUNT", quantity: 5, unit: "pc" });
  assert.deepEqual(await seedInventory(), { created: 0, existing: 2 });
  assert.deepEqual([await shop.balance(sample._id), await shop.balance(real)], [[5, 0], [700, 0]]);
  assert.equal(await StockBatch.countDocuments({ createdBy: admin._id }), 3);
  await shop.sound();
});
