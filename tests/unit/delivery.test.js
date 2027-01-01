import assert from "node:assert/strict";
import { test } from "node:test";
import * as server from "../../server/src/utils/delivery-fields.js";
import { normalizePhone as serverPhone } from "../../server/src/validators/delivery.js";
import { addressErrors, normalizeAddress, normalizePhone } from "../../src/lib/address-validation.js";
import { quoteChanges, stepFor, timeLeft } from "../../src/lib/checkout-steps.js";
import { planBody, planForm, planProblems, slotBody, slotForm, slotProblems, splitPins, zoneBody, zoneForm, zoneProblems } from "../../src/lib/delivery-forms.js";
import * as labels from "../../src/lib/delivery-labels.js";
import { readPin, savePin } from "../../src/lib/delivery-pin.js";

const codes = (pairs) => pairs.map(([code]) => code);

test("the words of the website cover exactly the codes of the API", () => {
  assert.deepEqual(codes(labels.addressLabels), [...server.addressLabels]);
  assert.deepEqual(codes(labels.weekdays), [...server.weekdays]);
  assert.deepEqual(codes(labels.recordStates), [...server.recordStates]);
  assert.deepEqual(codes(labels.slotViews), [...server.slotViews]);
  assert.deepEqual(codes(labels.slotStates).sort(), [...server.slotAvailabilities].sort());
  assert.deepEqual(codes(labels.dateStates).sort(), [...server.dateAvailabilities].sort());
  assert.deepEqual([...labels.serviceStates].sort(), [...server.serviceStates].sort());
  assert.deepEqual([...labels.checkoutStates].sort(), [...server.checkoutStates].sort());
});

test("dates and times are Indian, wherever the browser is", () => {
  assert.equal(labels.dayText("2030-01-11"), "Fri, 11 Jan");
  assert.match(labels.windowText({ startsAt: "2030-01-10T18:45:00Z", endsAt: "2030-01-10T20:30:00Z" }), /^12:15\sam to 2:00\sam$/i);
});

test("the time left comes from the two times of the API and never from the browser clock", () => {
  const session = { serverTime: "2030-01-10T10:00:00.000Z", expiresAt: "2030-01-10T10:15:00.000Z" };
  assert.equal(labels.timeLeftText(timeLeft(session, 0)), "15:00");
  assert.equal(labels.timeLeftText(timeLeft(session, 55_500)), "14:05");
  assert.deepEqual([labels.timeLeftText(1), labels.timeLeftText(0), labels.timeLeftText(-9000)], ["0:01", "0:00", "0:00"]);
});

test("only a six-digit PIN code is kept in the browser", () => {
  const kept = new Map(), storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  savePin("400001", storage);
  assert.deepEqual([[...kept.values()], readPin(storage)], [["400001"], "400001"]);
  for (const value of ["Flat 1, Example Street", "012345", "", "4000011"]) {
    savePin(value, storage);
    assert.deepEqual([kept.size, readPin(storage)], [0, ""], value);
  }
  storage.setItem([...kept.keys()][0] ?? "foodbox-delivery-pin", "<script>");
  assert.equal(readPin(storage), "", "A changed value is ignored.");
});

test("the address form reads phone numbers like the API", () => {
  for (const phone of ["98765 43210", "09876543210", "+91 98765-43210", "0091 98765 43210", "919876543210", "+44 20 7946 0958", "123", "abc"]) assert.equal(normalizePhone(phone), serverPhone(phone), phone);
  const address = normalizeAddress({ recipientName: "Zoë O'Neil", phone: "98765 43210", building: "12/A", line1: "4th Cross #7", city: "Mumbai", state: "Maharashtra", postalCode: "400001" });
  assert.deepEqual(addressErrors(address), {});
  assert.deepEqual(Object.keys(addressErrors({ ...address, building: "", phone: "123" })).sort(), ["building", "phone"]);
});

test("each checkout problem leads to the step that can solve it", () => {
  assert.deepEqual(["NOT_SERVICEABLE", "ADDRESS_NOT_FOUND", "SLOT_UNAVAILABLE", "STOCK_UNAVAILABLE", "MINIMUM_ORDER", "INVALID_COUPON", "CHECKOUT_NOT_CONFIGURED", undefined].map(stepFor), [0, 0, 1, "cart", "cart", "cart", null, null]);
  const quote = { pricing: { subtotalMinor: 53_700, discountMinor: 5370, deliveryMinor: 4900, taxMinor: 0, totalMinor: 53_230 }, address: { line1: "A" }, slot: { startsAt: "a", endsAt: "b" } };
  const changes = quoteChanges(quote, { ...quote, pricing: { ...quote.pricing, deliveryMinor: 5900, totalMinor: 54_230 } });
  assert.deepEqual(changes, ["Delivery: ₹49.00 is now ₹59.00", "Total: ₹532.30 is now ₹542.30"]);
  assert.equal(quoteChanges(quote, quote).length, 1, "A change without other amounts is still named.");
});

const zone = { name: "Test area", postalCodes: ["400001", "400002"], city: "Mumbai", baseFeeMinor: 4950, minimumSubtotalMinor: 0, freeDeliveryFromMinor: null, leadTimeMinutes: 120, deliveryDays: ["MON", "FRI"], closedDates: [], paused: false, codAvailable: false };

test("an area survives the way into the form and back", () => {
  assert.deepEqual(zoneBody(zoneForm(zone)), { ...zone, stateName: null, pauseNote: null });
  assert.equal(zoneForm(zone).fee, "49.50", "Rupees, not paise.");
  assert.deepEqual(zoneProblems(zoneForm(zone)), {});
  assert.deepEqual(splitPins("400001, 400002\n400001;400003"), ["400001", "400002", "400003"]);
  assert.deepEqual(Object.keys(zoneProblems({ ...zoneForm(), pins: "400001 4000", fee: "ten", freeFrom: "0", deliveryDays: [] })).sort(), ["baseFeeMinor", "deliveryDays", "freeDeliveryFromMinor", "leadTimeMinutes", "name", "postalCodes"]);
  assert.match(zoneProblems({ ...zoneForm(zone), pins: "400001 4000" }).postalCodes, /4000$/);
});

test("a slot and a plan are checked before they are sent", () => {
  const slot = { zone: { id: "z", name: "Test" }, date: "2030-01-11", startTime: "18:00", endTime: "21:00", startsAt: "2030-01-11T12:30:00Z", cutoffAt: "2030-01-11T09:30:00Z", capacity: 5, surchargeMinor: 1000 };
  assert.deepEqual(slotBody(slotForm(slot)), { zoneId: "z", date: "2030-01-11", startTime: "18:00", endTime: "21:00", capacity: 5, cutoffMinutes: 180, surchargeMinor: 1000 });
  assert.deepEqual(slotProblems(slotForm(slot)), {});
  assert.deepEqual(Object.keys(slotProblems({ ...slotForm(slot), endTime: "18:00", capacity: "-1", cutoff: "" })).sort(), ["capacity", "cutoffMinutes", "endTime"]);
  const plan = { ...planForm(), zone: slot.zone, from: "2030-01-11", to: "2030-01-20", days: ["SUN", "MON"], windows: [{ startTime: "09:00", endTime: "12:00" }], capacity: "4", cutoff: "60" };
  assert.deepEqual([planProblems(plan), planBody(plan).days, planBody(plan).surchargeMinor], [{}, ["MON", "SUN"], 0]);
  assert.deepEqual(Object.keys(planProblems({ ...plan, to: "2030-01-01", windows: [{ startTime: "", endTime: "" }] })).sort(), ["to", "windows.0.endTime", "windows.0.startTime"]);
});
