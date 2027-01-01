import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { checkDelivery } from "../src/services/delivery-check.js";
import { migrateDelivery } from "../src/services/delivery-migration.js";
import { sampleArea, seedDelivery } from "../src/services/delivery-seed.js";
import { weekdays } from "../src/utils/delivery-fields.js";
import { dayAfter, dayOf, momentOf } from "../src/utils/india-time.js";
import { browser, needsMongo, startApi } from "../test-support/api.js";
import { catalogueApi } from "../test-support/catalogue.js";
import { day, failed, ok } from "../test-support/checkout.js";
import { testAddress, testSlot } from "../test-support/delivery.js";

test("addresses, delivery areas, and delivery slots", needsMongo, async (t) => {
  const api = await startApi(t, "delivery"), { models } = api;
  const admin = await catalogueApi(api), guest = browser(api.base), today = dayOf(new Date()), tomorrow = dayAfter(today, 1);
  async function person(name) {
    await api.account(`${name}@example.test`, { name });
    return api.login(`${name}@example.test`);
  }
  const area = (fields) => ({ name: "Test area", postalCodes: ["400001"], baseFeeMinor: 4900, leadTimeMinutes: 0, deliveryDays: [...weekdays], state: "active", ...fields });
  const window = (zone, fields) => ({ zoneId: zone.id, date: tomorrow, startTime: "18:00", endTime: "21:00", cutoffMinutes: 60, capacity: 2, ...fields });
  const check = async (pincode) => ok(await guest.request(`/delivery/serviceability?pincode=${pincode}`));
  const slotsOn = async (date, pincode = "400001") => ok(await guest.request(`/delivery/slots?pincode=${pincode}&date=${date}`)).slots;

  await t.test("a customer keeps addresses with exactly one default, and the limit holds", async () => {
    const client = await person("addresses"), path = "/users/me/addresses";
    const list = async () => ok(await client.request(path));
    const [first, second, third] = [ok(await client.post(path, testAddress()), 201), ok(await client.post(path, testAddress({ label: "WORK" })), 201), ok(await client.post(path, testAddress({ label: "OTHER", labelName: "Mum", isDefault: true })), 201)];
    assert.deepEqual([first.isDefault, second.isDefault, third.isDefault], [true, false, true], "The first one is the default until another is chosen.");
    assert.deepEqual((await list()).filter(({ isDefault }) => isDefault).map(({ id }) => id), [third.id]);
    // Several requests at once still leave one default.
    await Promise.all([first, second, third, first, second].map(({ id }) => client.send("PUT", `${path}/${id}/default`)));
    assert.equal((await list()).filter(({ isDefault }) => isDefault).length, 1);
    ok(await client.send("PUT", `${path}/${third.id}/default`));
    const current = ok(await client.request(`${path}/${second.id}`));
    const edited = ok(await client.send("PATCH", `${path}/${second.id}`, { ...testAddress({ landmark: "Old gate" }), version: current.version }));
    assert.deepEqual([edited.landmark, edited.label], ["Old gate", undefined], "The form sends the whole address.");
    failed(await client.send("PATCH", `${path}/${second.id}`, { ...testAddress(), version: current.version }), 409, "ADDRESS_CHANGED");
    ok(await client.send("DELETE", `${path}/${third.id}`));
    assert.deepEqual((await list()).map(({ id, isDefault }) => [id, isDefault]), [[first.id, true], [second.id, false]], "The oldest one that is left takes over.");
    failed(await client.request(`${path}/${third.id}`), 404, "ADDRESS_NOT_FOUND");
    assert.ok(await models.Address.exists({ _id: third.id, archivedAt: { $ne: null } }), "Orders may still refer to it.");
    const many = await Promise.all(Array.from({ length: 22 }, () => client.post(path, testAddress())));
    assert.equal(many.filter(({ status }) => status === 201).length, 18);
    assert.ok(many.every(({ status, error }) => status === 201 || error.code === "ADDRESS_LIMIT"));
    assert.equal((await list()).length, 20);
  });

  await t.test("nobody reaches the address of another customer, and a request cannot name an owner", async () => {
    const [owner, stranger] = [await person("owner"), await person("stranger")], path = "/users/me/addresses";
    const { id } = ok(await owner.post(path, testAddress()), 201);
    for (const [method, suffix, body] of [["PATCH", "", { ...testAddress(), version: 0 }], ["DELETE", ""], ["PUT", "/default"]]) failed(await stranger.send(method, `${path}/${id}${suffix}`, body), 404, "ADDRESS_NOT_FOUND");
    failed(await stranger.request(`${path}/${id}`), 404, "ADDRESS_NOT_FOUND");
    assert.deepEqual(ok(await stranger.request(path)), []);
    failed(await stranger.post(path, { ...testAddress(), user: owner.user.id }), 422, "VALIDATION_ERROR");
    assert.equal((await guest.request(path)).status, 401);
    assert.equal((await stranger.request(path, { method: "POST", body: testAddress() })).status, 403, "Without the CSRF token, nothing is saved.");
  });

  await t.test("only administrators change areas and slots", async () => {
    await api.account("rider@example.test", { role: "DELIVERY_AGENT" });
    const rider = await api.login("rider@example.test"), buyer = await person("curious"), id = "a".repeat(24);
    for (const kind of ["delivery-zones", "delivery-slots"]) for (const [method, suffix, body] of [["GET", ""], ["GET", `/${id}`], ["POST", "", {}], ["PATCH", `/${id}`, { version: 0 }], ["DELETE", `/${id}`, { version: 0 }]]) {
      for (const client of [rider, buyer]) failed(await client.send(method, `/admin/${kind}${suffix}`, body), 403, "FORBIDDEN");
      assert.equal((await guest.send(method, `/admin/${kind}${suffix}`, body)).status, 401);
    }
    failed(await rider.send("POST", "/admin/delivery-slots/generate", {}), 403, "FORBIDDEN");
  });

  let zone;
  await t.test("a PIN code is unknown, served, or paused, and the answer reserves nothing", async () => {
    assert.deepEqual([(await check("400001")).status, (await check("400001")).message], ["NOT_SERVICEABLE", "FOODBOX has not opened a delivery area yet."]);
    zone = await admin.create("delivery-zones", area({ state: "inactive", city: "Mumbai", minimumSubtotalMinor: 20_000, freeDeliveryFromMinor: 90_000, postalCodes: ["400001", "400002"] }));
    assert.equal((await check("400001")).status, "NOT_SERVICEABLE", "An area that is switched off serves nobody.");
    zone = await admin.change("delivery-zones", zone, { state: "active" });
    let answer = await check("400001");
    assert.deepEqual([answer.status, answer.slotsAvailable, answer.city, answer.delivery], ["SERVICEABLE", false, "Mumbai", { feeMinor: 4900, minimumSubtotalMinor: 20_000, freeFromMinor: 90_000 }]);
    assert.equal(JSON.stringify(answer).includes("400002") || JSON.stringify(answer).includes("Test area"), false, "Internal names and other PIN codes stay out.");
    assert.equal((await check("400003")).status, "NOT_SERVICEABLE");
    for (const pin of ["4000", "abcdef", "012345", ""]) failed(await guest.request(`/delivery/serviceability?pincode=${pin}`), 422, "INVALID_PIN");
    zone = await admin.change("delivery-zones", zone, { paused: true, pauseNote: "Flooded roads" });
    answer = await check("400001");
    assert.deepEqual([answer.status, answer.message], ["TEMPORARILY_UNAVAILABLE", "Flooded roads"]);
    zone = await admin.change("delivery-zones", zone, { paused: false, pauseNote: null });
  });

  await t.test("a PIN code belongs to one active area at most", async () => {
    failed(await admin.send("POST", "/delivery-zones", area({ name: "Second", postalCodes: ["400009", "400002"] })), 409, "PIN_OVERLAP");
    const spare = await admin.create("delivery-zones", area({ name: "Second", postalCodes: ["400002"], state: "inactive" }));
    const reply = await admin.send("PATCH", `/delivery-zones/${spare.id}`, { version: spare.version, state: "active" });
    failed(reply, 409, "PIN_OVERLAP");
    assert.match(reply.error.message, /400002 already belongs to the active area “Test area”/);
    const pair = await Promise.all(["Left", "Right"].map((name) => admin.send("POST", "/delivery-zones", area({ name, postalCodes: ["410001"] }))));
    assert.deepEqual(pair.map(({ status }) => status).sort(), [201, 409], "The database decides when two arrive together.");
    failed(await admin.send("PATCH", `/delivery-zones/${zone.id}`, { version: 0, name: "Stale" }), 409, "CATALOGUE_CHANGED");
    const archived = await admin.archive("delivery-zones", spare);
    assert.deepEqual([archived.state, Boolean(await models.DeliveryZone.exists({ _id: spare.id }))], ["archived", true]);
    assert.deepEqual((await admin.get("/delivery-zones?q=400002")).map(({ id }) => id), [zone.id], "Archived areas are hidden from the ordinary list.");
    const events = (await models.AuditEvent.find({ resource: zone.id }).sort({ _id: 1 }).lean()).map(({ type, actor }) => [type, String(actor)]);
    assert.deepEqual(events.slice(0, 2), [["DELIVERY_ZONE_CREATED", admin.user.id], ["DELIVERY_ZONE_ACTIVATED", admin.user.id]]);
  });

  await t.test("slots appear with their date and state, and looking changes nothing", async () => {
    const evening = await admin.create("delivery-slots", window(zone));
    assert.deepEqual([evening.startsAt, evening.cutoffAt, evening.available, evening.phase], [momentOf(tomorrow, "18:00").toISOString(), momentOf(tomorrow, "17:00").toISOString(), 2, "open"]);
    const full = await admin.create("delivery-slots", window(zone, { startTime: "10:00", endTime: "12:00", capacity: 0, surchargeMinor: 1500 }));
    const off = await admin.create("delivery-slots", window(zone, { startTime: "13:00", endTime: "14:00", state: "inactive" }));
    const before = await models.DeliverySlot.find().sort({ _id: 1 }).lean();
    const found = await slotsOn(tomorrow);
    assert.deepEqual(found.map(({ id, state, surchargeMinor }) => [id, state, surchargeMinor]), [[full.id, "FULL", 1500], [off.id, "UNAVAILABLE", 0], [evening.id, "AVAILABLE", 0]]);
    assert.equal(/capacity|held|committed/i.test(JSON.stringify(found)), false, "Numbers of places are internal.");
    assert.deepEqual(await models.DeliverySlot.find().sort({ _id: 1 }).lean(), before);
    const calendar = ok(await guest.request("/delivery/slots?pincode=400001"));
    assert.deepEqual([calendar.dates.length, calendar.dates[0].date, calendar.dates[1], calendar.timeZone, calendar.slots], [8, today, { date: tomorrow, state: "AVAILABLE" }, "Asia/Kolkata", undefined]);
    assert.equal((await check("400001")).firstDate, tomorrow);
    for (const date of [dayAfter(today, -1), dayAfter(today, 8)]) failed(await guest.request(`/delivery/slots?pincode=400001&date=${date}`), 422, "INVALID_WINDOW");
    assert.deepEqual(ok(await guest.request(`/delivery/slots?pincode=400099&date=${tomorrow}`)).slots, []);
    failed(await admin.send("POST", "/delivery-slots", window(zone)), 409, "CONFLICT");
    failed(await admin.send("POST", "/delivery-slots", window(zone, { startTime: "21:00", endTime: "20:00" })), 422, "VALIDATION_ERROR");
    failed(await admin.send("POST", "/delivery-slots", window(zone, { date: dayAfter(today, -1) })), 422, "VALIDATION_ERROR");
  });

  await t.test("a closed date and a day without deliveries are never offered", async () => {
    zone = await admin.change("delivery-zones", zone, { closedDates: [tomorrow] });
    assert.deepEqual([ok(await guest.request("/delivery/slots?pincode=400001")).dates[1].state, (await slotsOn(tomorrow)).every(({ state }) => state === "UNAVAILABLE")], ["NO_DELIVERY", true]);
    failed(await admin.send("POST", "/delivery-slots", window(zone, { startTime: "07:00", endTime: "08:00" })), 422, "VALIDATION_ERROR");
    zone = await admin.change("delivery-zones", zone, { closedDates: [] });
  });

  await t.test("creating the same plan twice adds nothing and keeps edited slots", async () => {
    const plan = { zoneId: zone.id, from: dayAfter(today, 2), to: dayAfter(today, 6), days: [...weekdays], windows: [{ startTime: "09:00", endTime: "12:00" }, { startTime: "18:00", endTime: "21:00" }], capacity: 5, cutoffMinutes: 120 };
    const run = async (fields) => ok(await admin.client.post("/admin/delivery-slots/generate", { ...plan, ...fields }));
    const both = await Promise.all([run(), run()]);
    assert.deepEqual([both[0].created + both[1].created, both[0].existing + both[1].existing], [10, 10], "Also when it runs twice at once.");
    const [slot] = await admin.get(`/delivery-slots?zoneId=${zone.id}&date=${plan.from}`);
    await admin.change("delivery-slots", slot, { capacity: 1, state: "inactive" });
    assert.deepEqual(await run(), { created: 0, existing: 10, skipped: 0 });
    assert.deepEqual((({ capacity, state }) => [capacity, state])(await admin.get(`/delivery-slots/${slot.id}`)), [1, "inactive"]);
    assert.equal((await run({ from: today, to: today, windows: [{ startTime: "00:00", endTime: "00:01" }] })).skipped, 1, "A window that is over today is left out.");
    failed(await admin.client.post("/admin/delivery-slots/generate", { ...plan, from: plan.to, to: plan.from }), 422, "VALIDATION_ERROR");
  });

  await t.test("the capacity never goes below the places taken, and past slots stay as they were", async () => {
    const slot = await admin.create("delivery-slots", window(zone, { startTime: "15:00", endTime: "17:00", capacity: 3 }));
    await models.DeliverySlot.updateOne({ _id: slot.id }, { $set: { heldCapacity: 1, committedCapacity: 1 } });
    failed(await admin.send("PATCH", `/delivery-slots/${slot.id}`, { version: slot.version, capacity: 1 }), 409, "SLOT_BOOKED");
    failed(await admin.send("PATCH", `/delivery-slots/${slot.id}`, { version: slot.version, startTime: "14:00" }), 409, "SLOT_BOOKED");
    failed(await admin.send("DELETE", `/delivery-slots/${slot.id}`, { version: slot.version }), 409, "SLOT_BOOKED");
    const smaller = await admin.change("delivery-slots", slot, { capacity: 2 });
    assert.deepEqual([smaller.held, smaller.committed, smaller.available, smaller.phase], [1, 1, 0, "full"]);
    await models.DeliverySlot.updateOne({ _id: slot.id }, { $set: { heldCapacity: 0, committedCapacity: 0 } });
    const past = await testSlot({ _id: new mongoose.Types.ObjectId(zone.id) }, { startsAt: new Date(Date.now() - 2 * day) });
    failed(await admin.send("PATCH", `/delivery-slots/${past.id}`, { version: 0, capacity: 9 }), 409, "SLOT_BOOKED");
    assert.ok((await admin.get("/delivery-slots?view=past")).some(({ id, phase }) => id === past.id && phase === "past"));
  });

  await t.test("the development fixtures are labelled, repeatable, and leave edits alone", async () => {
    await person("fixture");
    assert.equal((await seedDelivery({ horizonDays: 3, dryRun: true })).area, "created");
    assert.equal(await models.DeliveryZone.countDocuments({ name: sampleArea.name }), 0, "A preview writes nothing.");
    const first = await seedDelivery({ horizonDays: 3, customerEmail: "fixture@example.test" });
    assert.deepEqual([first.area, first.address, first.created >= 6], ["created", "created", true]);
    const again = await seedDelivery({ horizonDays: 3, customerEmail: "fixture@example.test" });
    assert.deepEqual([again.area, again.address, again.created], ["existing", "existing", 0]);
    assert.match(sampleArea.name, /not a real FOODBOX area/);
    const stored = (await admin.get("/delivery-zones?q=999001"))[0];
    await admin.archive("delivery-zones", stored);
    assert.equal((await seedDelivery({ horizonDays: 5 })).area, "archived");
  });

  await t.test("slots from before areas are converted once, keep their bookings, and serve nobody until checked", async () => {
    const at = (days, hours = 0) => new Date(Date.now() + days * day + hours * 3_600_000), old = (label, startsAt, fields) => ({ _id: new mongoose.Types.ObjectId(), label, postalCodes: ["500002", "500001"], startsAt, endsAt: new Date(+startsAt + 3_600_000), feeMinor: 4000, capacity: 5, bookedCount: 0, active: true, __v: 0, ...fields });
    const [ahead, dear, twin, gone] = [old("Evening", at(2)), old("Peak", at(3), { feeMinor: 6000 }), old("Peak again", at(3)), old("Past", at(-5), { bookedCount: 2 })];
    twin.startsAt = dear.startsAt; twin.endsAt = dear.endsAt;
    const user = new mongoose.Types.ObjectId(), order = (slot, status) => ({ _id: new mongoose.Types.ObjectId(), orderNumber: `FBX-${randomUUID().replaceAll("-", "").toUpperCase()}`, user, status, delivery: { slot: slot._id }, createdAt: new Date() });
    ahead.bookedCount = 1;
    await models.DeliverySlot.collection.insertMany([ahead, dear, twin, gone]);
    await models.Order.collection.insertMany([order(ahead, "confirmed"), order(ahead, "cancelled"), order(gone, "delivered"), order(gone, "delivery_failed")]);
    assert.ok((await checkDelivery()).notices.some(({ code }) => code === "MIGRATION_WAITING"));
    assert.equal((await admin.get("/delivery-slots?q=Evening")).length, 0, "Unconverted slots do not break the admin list.");
    const preview = await migrateDelivery();
    assert.deepEqual([preview.slots, preview.upcoming, preview.bookings, preview.areas.length, preview.duplicates.length], [4, 3, 3, 1, 1]);
    assert.ok((await models.DeliverySlot.collection.findOne({ _id: ahead._id })).bookedCount === 1, "A preview writes nothing.");
    await migrateDelivery({ apply: true });
    const [created] = await admin.get("/delivery-zones?q=500001");
    assert.deepEqual([created.state, created.baseFeeMinor, created.postalCodes], ["inactive", 4000, ["500001", "500002"]]);
    assert.equal((await check("500001")).status, "NOT_SERVICEABLE");
    const stored = Object.fromEntries((await models.DeliverySlot.find({ _id: { $in: [ahead, dear, twin, gone].map(({ _id }) => _id) } }).lean()).map((slot) => [String(slot._id), slot]));
    assert.deepEqual([ahead, dear, gone].map(({ _id }) => { const slot = stored[_id]; return [slot.committedCapacity, slot.surchargeMinor, Boolean(slot.zone), slot.bookedCount, slot.label]; }),
      [[1, 0, true, undefined, undefined], [0, 2000, true, undefined, undefined], [2, 0, false, undefined, undefined]]);
    assert.equal(stored[twin._id].zone, undefined);
    assert.deepEqual((await migrateDelivery({ apply: true })).slots, 0, "Repeating it finds nothing to do.");
    assert.equal(await mongoose.connection.db.collection("legacydeliveryslots").countDocuments(), 4);
    assert.deepEqual((await checkDelivery()).errors, []);
  });
});
