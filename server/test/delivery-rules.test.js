import assert from "node:assert/strict";
import { test } from "node:test";
import { bookableDays, checkoutAmounts, closesAt, dateAvailability, deliversOn, deliveryCharge, freeCapacity, includedTax, slotAvailability } from "../src/services/delivery-rules.js";
import { maxAddresses, weekdays } from "../src/utils/delivery-fields.js";
import { dayOf, momentOf, timeOf, weekdayOf } from "../src/utils/india-time.js";
import { addressCreate, addressUpdate, checkoutQuote, checkoutSession, normalizePhone, slotCreate, slotGenerate, slotQuery, zoneCreate } from "../src/validators/delivery.js";

const id = "a".repeat(24);
const address = {
  recipientName: "Zoë O'Neil-Śrī 2nd", phone: "98765 43210", building: "12/A, “Test” House", line1: "4th Cross #7", city: "Mumbai", state: "Maharashtra", postalCode: "400001",
};
const problems = (schema, value) => schema.safeParse(value).error?.issues.map(({ path }) => path.join(".")) ?? [];

/* ---------- Addresses ---------- */

test("an ordinary address is accepted with its own characters, and gets the country and the phone format", () => {
  const result = addressCreate.parse({ ...address, locality: "  ", landmark: "Near the temple", label: "OTHER", labelName: "Mum's place" });
  assert.deepEqual([result.recipientName, result.building, result.phone, result.countryCode, result.locality], [address.recipientName, address.building, "+919876543210", "IN", undefined]);
});

test("missing, malformed, and overlong address fields are named", () => {
  assert.deepEqual(problems(addressCreate, {}).sort(), ["building", "city", "line1", "phone", "postalCode", "recipientName", "state"]);
  for (const postalCode of ["40001", "4000011", "012345", "40000a", "", "400 01"]) assert.deepEqual(problems(addressCreate, { ...address, postalCode }), ["postalCode"], postalCode);
  for (const phone of ["12345", "+91 12", "98765abc10", "+91 98765 432101", ""]) assert.deepEqual(problems(addressCreate, { ...address, phone }), ["phone"], phone);
  for (const [field, length] of [["recipientName", 100], ["building", 120], ["line1", 160], ["line2", 160], ["locality", 120], ["landmark", 120], ["city", 100], ["state", 100], ["deliveryInstructions", 300]]) {
    assert.deepEqual(problems(addressCreate, { ...address, [field]: "x".repeat(length) }), [], field);
    assert.deepEqual(problems(addressCreate, { ...address, [field]: "x".repeat(length + 1) }), [field]);
  }
  assert.deepEqual(problems(addressCreate, { ...address, countryCode: "GB" }), ["countryCode"]);
  assert.deepEqual(problems(addressCreate, { ...address, label: "HOME", labelName: "Mine" }), ["labelName"]);
  assert.equal(addressCreate.safeParse({ ...address, user: id }).success, false, "Nobody can name an owner.");
  assert.deepEqual(problems(addressUpdate, address), ["version"]);
  assert.ok(maxAddresses >= 5);
});

test("the usual ways to write a phone number become one form", () => {
  for (const value of ["9876543210", "09876543210", "919876543210", "+91 98765-43210", "0091 98765 43210", "+91 (98765) 43210", "+91 0 98765 43210"]) assert.equal(normalizePhone(value), "+919876543210", value);
  assert.equal(normalizePhone("+44 20 7946 0958"), "+442079460958");
});

/* ---------- Dates and slots ---------- */

const zone = (fields = {}) => ({ status: "active", paused: false, leadTimeMinutes: 0, deliveryDays: [...weekdays], closedDates: [], baseFeeMinor: 4900, minimumSubtotalMinor: 0, ...fields });
const now = momentOf("2030-01-10", "12:00");
const slot = (date, start, end, fields = {}) => {
  const startsAt = momentOf(date, start);
  return { date, startsAt, endsAt: momentOf(date, end), cutoffAt: new Date(+startsAt - 3_600_000), capacity: 2, heldCapacity: 0, committedCapacity: 0, status: "active", ...fields };
};
const stateOf = (value, area = zone(), context = {}) => slotAvailability(value, area, { now, horizonDays: 7, ...context });

test("a slot is available, full, closed, or not offered", () => {
  assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00")), "AVAILABLE");
  assert.equal(stateOf(slot("2030-01-09", "18:00", "21:00")), "CLOSED", "A slot in the past");
  assert.equal(stateOf(slot("2030-01-10", "13:00", "15:00")), "CLOSED", "The cutoff is this very minute.");
  assert.equal(stateOf(slot("2030-01-10", "13:01", "15:00")), "AVAILABLE");
  assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00", { heldCapacity: 1, committedCapacity: 1 })), "FULL");
  assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00", { heldCapacity: 1, committedCapacity: 1 }), zone(), { own: true }), "AVAILABLE", "The own place counts for its customer.");
  assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00", { capacity: 0 })), "FULL");
  assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00", { status: "inactive" })), "UNAVAILABLE");
  for (const area of [zone({ status: "inactive" }), zone({ paused: true }), zone({ closedDates: ["2030-01-11"] }), zone({ deliveryDays: ["SAT"] })]) assert.equal(stateOf(slot("2030-01-11", "18:00", "21:00"), area), "UNAVAILABLE");
  assert.equal(freeCapacity({ capacity: 1, heldCapacity: 1, committedCapacity: 1 }), 0, "Never negative");
});

test("the lead time of an area can close bookings before the cutoff", () => {
  const evening = slot("2030-01-10", "18:00", "21:00");
  assert.equal(+closesAt(evening, zone()), +momentOf("2030-01-10", "17:00"));
  assert.equal(+closesAt(evening, zone({ leadTimeMinutes: 360 })), +momentOf("2030-01-10", "12:00"));
  assert.deepEqual([stateOf(evening), stateOf(evening, zone({ leadTimeMinutes: 360 }))], ["AVAILABLE", "CLOSED"]);
});

test("the booking horizon counts calendar days in India", () => {
  const days = bookableDays(7, now);
  assert.deepEqual([days.length, days[0], days.at(-1)], [8, "2030-01-10", "2030-01-17"]);
  assert.equal(stateOf(slot("2030-01-17", "18:00", "21:00")), "AVAILABLE");
  assert.equal(stateOf(slot("2030-01-18", "18:00", "21:00")), "UNAVAILABLE");
  // 23:59 and 00:00 in India are 18:29 and 18:30 of the same day in UTC.
  assert.equal(bookableDays(1, new Date("2030-01-10T18:29:59Z"))[0], "2030-01-10");
  assert.equal(bookableDays(1, new Date("2030-01-10T18:30:00Z"))[0], "2030-01-11");
  assert.deepEqual(bookableDays(2, new Date("2028-02-28T06:00:00Z")), ["2028-02-28", "2028-02-29", "2028-03-01"], "Leap day");
  assert.deepEqual(bookableDays(1, new Date("2030-12-31T06:00:00Z")), ["2030-12-31", "2031-01-01"]);
});

test("clock times are Indian times, whatever the server's own time zone is", () => {
  assert.equal(momentOf("2030-01-11", "00:15").toISOString(), "2030-01-10T18:45:00.000Z");
  assert.deepEqual([dayOf(momentOf("2030-01-11", "00:15")), timeOf(momentOf("2030-01-11", "00:15")), weekdayOf("2030-01-11")], ["2030-01-11", "00:15", "FRI"]);
});

test("a whole date is summed up from its slots", () => {
  assert.equal(dateAvailability("2030-01-11", zone(), ["FULL", "AVAILABLE", "CLOSED"]), "AVAILABLE");
  assert.equal(dateAvailability("2030-01-11", zone(), ["CLOSED", "FULL"]), "FULL");
  assert.equal(dateAvailability("2030-01-11", zone(), ["CLOSED"]), "CLOSED");
  assert.equal(dateAvailability("2030-01-11", zone(), ["UNAVAILABLE"]), "UNAVAILABLE");
  assert.equal(dateAvailability("2030-01-11", zone(), []), "NO_SLOTS");
  assert.equal(dateAvailability("2030-01-11", zone({ closedDates: ["2030-01-11"] }), ["AVAILABLE"]), "NO_DELIVERY");
  assert.equal(deliversOn(zone({ deliveryDays: ["FRI"] }), "2030-01-11"), true);
});

/* ---------- Amounts ---------- */

const inclusive = { mode: "inclusive" }, additional = { mode: "additional", itemBps: 500, deliveryBps: 1800 };

test("the known fixture: kits 53,700, 10 percent coupon, delivery 4,900, no added tax, 53,230 in total", () => {
  const { deliveryMinor } = deliveryCharge(zone(), slot("2030-01-11", "18:00", "21:00"), 53_700);
  assert.deepEqual(checkoutAmounts({ subtotalMinor: 53_700, discountMinor: 5370, deliveryMinor, couponCode: "TENOFF", tax: inclusive }),
    { currency: "INR", subtotalMinor: 53_700, discountMinor: 5370, deliveryMinor: 4900, taxMinor: 0, totalMinor: 53_230, taxMode: "inclusive", couponCode: "TENOFF" });
});

test("free delivery and the minimum look at the kits before a coupon, and a surcharge stays", () => {
  const area = zone({ freeDeliveryFromMinor: 50_000, minimumSubtotalMinor: 20_000 }), peak = { surchargeMinor: 1500 };
  assert.deepEqual(deliveryCharge(area, {}, 49_999), { baseFeeMinor: 4900, surchargeMinor: 0, free: false, deliveryMinor: 4900, missingMinor: 0 });
  assert.deepEqual(deliveryCharge(area, peak, 50_000), { baseFeeMinor: 0, surchargeMinor: 1500, free: true, deliveryMinor: 1500, missingMinor: 0 });
  assert.equal(deliveryCharge(area, {}, 19_999).missingMinor, 1);
  assert.equal(deliveryCharge(area, {}, 20_000).missingMinor, 0);
});

test("tax is added at the configured rates, or named inside the price, always in whole paise", () => {
  const amounts = checkoutAmounts({ subtotalMinor: 53_700, discountMinor: 5370, deliveryMinor: 4900, tax: additional });
  assert.deepEqual([amounts.taxMinor, amounts.totalMinor, amounts.includedTaxMinor], [2417 + 882, 53_230 + 3299, undefined], "5% of 48,330 is 2,416.5 and rounds up.");
  const known = checkoutAmounts({ subtotalMinor: 10_500, deliveryMinor: 1180, tax: { mode: "inclusive", itemBps: 500, deliveryBps: 1800 } });
  assert.deepEqual([known.taxMinor, known.includedTaxMinor, known.totalMinor], [0, 500 + 180, 11_680]);
  assert.equal(includedTax(1, 1800), 0);
  assert.equal(includedTax(9_007_199_254_740_991, 0), 0);
  for (let subtotalMinor = 1; subtotalMinor < 2000; subtotalMinor += 37) {
    const { totalMinor, taxMinor } = checkoutAmounts({ subtotalMinor, deliveryMinor: 333, tax: additional });
    assert.ok(Number.isSafeInteger(taxMinor) && totalMinor === subtotalMinor + 333 + taxMinor);
  }
});

/* ---------- Requests ---------- */

test("a checkout request has no place for amounts, owners, or a made-up fingerprint", () => {
  const request = { addressId: id, slotId: id, version: 0 };
  assert.ok(checkoutQuote.safeParse(request).success);
  for (const extra of [{ totalMinor: 1 }, { deliveryMinor: 0 }, { userId: id }, { couponCode: "X" }]) assert.equal(checkoutQuote.safeParse({ ...request, ...extra }).success, false);
  assert.deepEqual(problems(checkoutSession, { ...request, fingerprint: "nope" }), ["fingerprint"]);
  assert.ok(checkoutSession.safeParse({ ...request, fingerprint: "a".repeat(64) }).success);
  assert.deepEqual(problems(slotQuery, { pincode: "400001", date: "2030-02-30" }), ["date"]);
});

test("areas and slots are checked field by field", () => {
  const area = { name: "Test", postalCodes: ["400001"], baseFeeMinor: 0, leadTimeMinutes: 0, deliveryDays: ["MON"] };
  assert.ok(zoneCreate.safeParse(area).success);
  assert.deepEqual(problems(zoneCreate, { ...area, postalCodes: ["400001", "400001"] }), ["postalCodes"]);
  assert.deepEqual(problems(zoneCreate, { ...area, baseFeeMinor: 10.5, deliveryDays: [] }).sort(), ["baseFeeMinor", "deliveryDays"]);
  assert.equal(zoneCreate.safeParse({ ...area, state: "archived" }).success, false);
  const window = { zoneId: id, date: "2030-01-11", startTime: "18:00", endTime: "21:00", cutoffMinutes: 60, capacity: 5 };
  assert.ok(slotCreate.safeParse(window).success);
  assert.deepEqual(problems(slotCreate, { ...window, startTime: "24:00", capacity: -1 }).sort(), ["capacity", "startTime"]);
  assert.equal(slotCreate.safeParse({ ...window, heldCapacity: 1 }).success, false);
  const plan = { zoneId: id, from: "2030-01-11", to: "2030-06-11", days: ["MON"], windows: [{ startTime: "18:00", endTime: "21:00" }], capacity: 5, cutoffMinutes: 60 };
  assert.deepEqual(problems(slotGenerate, plan), ["to"]);
});
