// Made-up delivery areas, windows, and addresses for tests. None of them is a real FOODBOX area.
import { randomUUID } from "node:crypto";
import { CheckoutSession, DeliverySlot, DeliveryZone } from "../src/models/index.js";
import { weekdays } from "../src/utils/delivery-fields.js";
import { dayOf } from "../src/utils/india-time.js";

const hour = 3_600_000;
let steps = 0;

export const testAddress = (fields = {}) => ({
  recipientName: "Test Buyer", phone: "+919000000000", building: "Flat 1, Example House", line1: "Example Street", city: "Mumbai", state: "Maharashtra", postalCode: "400001", ...fields,
});

export const testZone = (fields = {}) => DeliveryZone.create({
  name: "Test area", postalCodes: ["400001"], status: "active", baseFeeMinor: 4000, leadTimeMinutes: 0, deliveryDays: [...weekdays], ...fields,
});

/** A window that starts in a number of hours. Every call moves it by a second, so that no two are the same. */
export function testSlot(zone, { inHours = 24, hours = 1, ...fields } = {}) {
  const startsAt = fields.startsAt ?? new Date(Date.now() + inHours * hour + (steps += 1) * 1000);
  return DeliverySlot.create({ zone: zone._id ?? zone, date: dayOf(startsAt), startsAt, endsAt: new Date(+startsAt + hours * hour), cutoffAt: startsAt, capacity: 5, ...fields });
}

/** The steps of a checkout, sent by a client with `send(method, path, body, headers)`. */
export const checkoutSteps = (send) => ({
  quote: (address, slot, version) => send("POST", "/checkout/quote", { addressId: address.id, slotId: String(slot.id ?? slot._id), version }),
  prepare: (address, slot, version, fingerprint, key = randomUUID()) => send("POST", "/checkout/sessions", { addressId: address.id, slotId: String(slot.id ?? slot._id), version, fingerprint }, { "Idempotency-Key": key }),
  // The fingerprint comes from the record, so that asking for it cannot end the checkout first.
  async order(sessionId, { key = randomUUID(), fingerprint, paymentMethod = "cod" } = {}) {
    fingerprint ??= (await CheckoutSession.findById(sessionId).select("fingerprint").lean())?.fingerprint ?? "0".repeat(64);
    return send("POST", "/orders", { checkoutSessionId: sessionId, paymentMethod, fingerprint }, { "Idempotency-Key": key });
  },
});
