import mongoose from "mongoose";
import { DeliverySlot, DeliveryZone } from "../models/index.js";
import { weekdays } from "../utils/delivery-fields.js";
import { dayOf } from "../utils/india-time.js";

const backupCollection = "legacydeliveryslots";
const oldFields = { $or: ["bookedCount", "postalCodes", "feeMinor", "active", "label"].map((name) => ({ [name]: { $exists: true } })) };
const pinsOf = ({ postalCodes = [] }) => [...new Set(postalCodes)].sort();
const areaName = (pins) => `Earlier slots: ${pins[0]}${pins.length > 1 ? ` and ${pins.length - 1} more` : ""}`;

/** Areas are made from slots only when a slot still lies ahead. They start inactive, so nobody is served before an administrator checked them. */
async function areaFor(pins, slots, { apply, areas }) {
  const key = pins.join(), known = areas.get(key);
  if (known) return known;
  const stored = await DeliveryZone.findOne({ postalCodes: { $size: pins.length, $all: pins }, status: { $ne: "archived" } }).select("name baseFeeMinor").lean();
  const fee = Math.min(...slots.filter((slot) => pinsOf(slot).join() === key).map(({ feeMinor = 0 }) => feeMinor));
  const area = stored ?? (apply ? (await DeliveryZone.create({ name: areaName(pins), postalCodes: pins, baseFeeMinor: fee, leadTimeMinutes: 0, deliveryDays: [...weekdays] })).toObject() : { name: areaName(pins), baseFeeMinor: fee });
  areas.set(key, { ...area, pins, existed: Boolean(stored) });
  return areas.get(key);
}

/**
 * Brings delivery slots from before Phase 8 to the current form. Their bookings become committed
 * places, so nobody loses a delivery. The original records are copied to `legacydeliveryslots`
 * first. Without `apply` it only reads. Safe to repeat, also after it stopped halfway.
 */
export async function migrateDelivery({ apply = false, now = new Date() } = {}) {
  const { db } = mongoose.connection, areas = new Map(), windows = new Set();
  const slots = await DeliverySlot.collection.find(oldFields).sort({ startsAt: 1, _id: 1 }).toArray();
  const upcoming = slots.filter((slot) => slot.startsAt > now && pinsOf(slot).length);
  const report = { slots: slots.length, upcoming: upcoming.length, bookings: 0, areas: [], duplicates: [] };
  for (const slot of slots) {
    const booked = slot.bookedCount ?? slot.committedCapacity ?? 0, pins = pinsOf(slot);
    report.bookings += booked;
    const area = upcoming.includes(slot) ? await areaFor(pins, upcoming, { apply, areas }) : null;
    const window = area && `${pins.join()}-${+slot.startsAt}-${+slot.endsAt}`;
    // The same window twice in one area is not possible any more. The second keeps its orders, but is not offered.
    const twice = area && (windows.has(window) || Boolean(area._id && await DeliverySlot.exists({ _id: { $ne: slot._id }, zone: area._id, startsAt: slot.startsAt, endsAt: slot.endsAt })));
    if (twice) report.duplicates.push({ id: String(slot._id), label: slot.label, startsAt: slot.startsAt });
    if (window) windows.add(window);
    if (!apply) continue;
    await db.collection(backupCollection).updateOne({ _id: slot._id }, { $setOnInsert: { ...slot, _id: undefined, savedAt: now } }, { upsert: true, ignoreUndefined: true });
    await DeliverySlot.collection.updateOne({ _id: slot._id }, {
      $set: {
        ...(area && !twice && { zone: area._id }), date: dayOf(slot.startsAt), cutoffAt: slot.cutoffAt ?? slot.startsAt, status: slot.status ?? (slot.active === false ? "inactive" : "active"),
        committedCapacity: booked, heldCapacity: slot.heldCapacity ?? 0, surchargeMinor: slot.surchargeMinor ?? (area ? Math.max(0, (slot.feeMinor ?? 0) - area.baseFeeMinor) : 0), updatedAt: now,
      },
      $unset: { bookedCount: "", postalCodes: "", feeMinor: "", active: "", label: "" }, $inc: { __v: 1 },
    });
  }
  report.areas = [...areas.values()].map(({ name, pins, existed }) => ({ name, postalCodes: pins, existed }));
  return report;
}
