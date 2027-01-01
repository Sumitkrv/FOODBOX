import { DeliverySlot, DeliveryZone } from "../models/index.js";
import { postalCodePattern } from "../utils/delivery-fields.js";
import { windowText } from "../utils/india-time.js";
import { AppError } from "../utils/app-error.js";
import { bookableDays, closesAt, dateAvailability, slotAvailability } from "./delivery-rules.js";

/*
 * Where and when FOODBOX delivers. Only areas that an administrator set up and activated count.
 * Everything here reads: looking at a slot reserves nothing.
 */

const pauseText = "Deliveries to this area are paused for the moment.";

export const zoneFor = (postalCode, session = null) => DeliveryZone.findOne({ postalCodes: postalCode, status: "active" }).session(session).lean();

/** A malformed PIN code is a mistake in the request, unlike one where FOODBOX does not deliver. */
function requirePin(pincode) {
  if (!postalCodePattern.test(pincode ?? "")) {
    throw new AppError(422, "INVALID_PIN", "Enter a six-digit PIN code.", [{ field: "query.pincode", message: "Enter a six-digit PIN code." }]);
  }
}

const offered = (zone, days, session = null) => DeliverySlot.find({ zone: zone._id, date: { $in: days }, status: { $ne: "archived" } }).sort({ startsAt: 1, _id: 1 }).limit(500).session(session).lean();

async function dates(zone, config, now) {
  const { horizonDays } = config.delivery, days = bookableDays(horizonDays, now), slots = await offered(zone, days);
  const states = new Map(days.map((day) => [day, []]));
  for (const slot of slots) states.get(slot.date).push(slotAvailability(slot, zone, { now, horizonDays }));
  return { slots, dates: days.map((date) => ({ date, state: dateAvailability(date, zone, states.get(date)) })) };
}

/** Public facts about the area. Its internal name and its other PIN codes stay out. */
const describe = (zone) => ({
  ...(zone.city && { city: zone.city }), ...(zone.stateName && { state: zone.stateName }),
  delivery: {
    feeMinor: zone.baseFeeMinor, minimumSubtotalMinor: zone.minimumSubtotalMinor,
    ...(Number.isInteger(zone.freeDeliveryFromMinor) && { freeFromMinor: zone.freeDeliveryFromMinor }),
  },
});

export async function serviceability(pincode, config, now = new Date()) {
  requirePin(pincode);
  const zone = await zoneFor(pincode);
  if (!zone) {
    const anywhere = await DeliveryZone.exists({ status: "active" });
    return {
      pincode, status: "NOT_SERVICEABLE", slotsAvailable: false, checkedAt: now,
      message: anywhere ? "We do not deliver to this PIN code yet." : "FOODBOX has not opened a delivery area yet.",
    };
  }
  if (zone.paused) return { pincode, status: "TEMPORARILY_UNAVAILABLE", message: zone.pauseNote ?? pauseText, ...describe(zone), slotsAvailable: false, checkedAt: now };
  const first = (await dates(zone, config, now)).dates.find(({ state }) => state === "AVAILABLE");
  return {
    pincode, status: "SERVICEABLE", message: first ? "We deliver to this PIN code." : "We deliver to this PIN code, but no delivery window is open right now.",
    ...describe(zone), slotsAvailable: Boolean(first), ...(first && { firstDate: first.date }), checkedAt: now,
  };
}

/** The booking calendar, and the windows of one date when it is given. */
export async function deliveryOptions({ pincode, date }, config, now = new Date()) {
  requirePin(pincode);
  const { horizonDays } = config.delivery, calendar = bookableDays(horizonDays, now);
  if (date && !calendar.includes(date)) {
    const message = date < calendar[0] ? "This date is in the past." : `Deliveries can be booked up to ${horizonDays} days ahead.`;
    throw new AppError(422, "INVALID_WINDOW", message, [{ field: "query.date", message }]);
  }
  const zone = await zoneFor(pincode);
  const status = !zone ? "NOT_SERVICEABLE" : zone.paused ? "TEMPORARILY_UNAVAILABLE" : "SERVICEABLE";
  const base = { pincode, status, timeZone: config.delivery.timeZone, checkedAt: now };
  if (status !== "SERVICEABLE") return { ...base, ...(zone && { message: zone.pauseNote ?? pauseText }), dates: [], ...(date && { date, slots: [] }) };
  const { slots, dates: days } = await dates(zone, config, now);
  return {
    ...base, dates: days,
    ...(date && { date, slots: slots.filter((slot) => slot.date === date).map((slot) => ({ ...slotView(slot, zone), state: slotAvailability(slot, zone, { now, horizonDays }) })) }),
  };
}

export const slotView = (slot, zone) => ({
  id: String(slot._id), date: slot.date, startsAt: slot.startsAt, endsAt: slot.endsAt, closesAt: closesAt(slot, zone), label: windowText(slot), surchargeMinor: slot.surchargeMinor ?? 0,
});

const slotProblems = {
  UNAVAILABLE: "This delivery window is not offered.", CLOSED: "Bookings for this delivery window have closed.", FULL: "This delivery window is full.",
};

/**
 * The area and the slot of a checkout, or the reason why it cannot go there. `hold` is the customer's
 * own open checkout. `accepted` checks a checkout that was prepared in time, so only what an
 * administrator switched off counts, and not the clock.
 */
export async function requireDelivery({ postalCode, slotId }, config, { session = null, hold, accepted = false, now = new Date() } = {}) {
  const zone = await zoneFor(postalCode, session);
  if (!zone) throw new AppError(409, "NOT_SERVICEABLE", "We do not deliver to the PIN code of this address.");
  if (zone.paused) throw new AppError(409, "DELIVERY_PAUSED", zone.pauseNote ?? pauseText);
  const slot = await DeliverySlot.findOne({ _id: slotId, zone: zone._id }).session(session).lean();
  if (!slot) throw new AppError(409, "SLOT_UNAVAILABLE", "This delivery window does not belong to the area of your address. Choose another one.");
  const state = slotAvailability(slot, zone, { now, horizonDays: config.delivery.horizonDays, own: hold?.slot === String(slot._id) });
  if (state !== "AVAILABLE" && !(accepted && state === "CLOSED")) throw new AppError(409, "SLOT_UNAVAILABLE", `${slotProblems[state]} Choose another one.`);
  return { zone, slot };
}
