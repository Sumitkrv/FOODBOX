import { commerceTransaction } from "../config/commerce-transaction.js";
import { CheckoutSession, DeliverySlot, DeliveryZone } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayAfter, dayOf, momentOf, timeOf } from "../utils/india-time.js";
import { assign, changedFields, checkRecord, escapePattern, fieldError, loadRecord, pageMeta } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { invalidateCheckout } from "./checkout-holds.js";
import { deliversOn, freeCapacity } from "./delivery-rules.js";

const stateActions = { active: "ACTIVATED", inactive: "DEACTIVATED", archived: "ARCHIVED" };
const farthestDays = 366;
export const maxGenerated = 300;

/* ---------- Checkouts that a change would end ---------- */

/**
 * A change that takes an offer away also ends the checkouts that rely on it. The administrator has
 * to say so. Without that, nothing is saved, and the reply names how many customers it concerns.
 */
async function requireConsent(filter, endCheckouts, session) {
  const open = await CheckoutSession.countDocuments({ ...filter, status: "HELD", expiresAt: { $gt: new Date() } }).session(session);
  if (open && !endCheckouts) {
    throw new AppError(409, "CHECKOUTS_ACTIVE", `${open} ${open === 1 ? "customer is" : "customers are"} checking out with this right now. Wait until they are done, or end ${open === 1 ? "that checkout" : "those checkouts"}. Their carts stay.`);
  }
}

/** Runs after the change was saved. What it misses, the background job finds in its next round. */
async function endCheckouts(filter, reason, context) {
  const open = await CheckoutSession.find({ ...filter, status: "HELD" }).select("_id").limit(500).lean();
  for (const { _id } of open) await invalidateCheckout(_id, reason, { ...context, service: "admin-delivery" });
}

async function recordChange(session, context, { resourceType, record, label, isNew, before, changes }) {
  const save = (action, fields) => recordAudit(session, context, { resourceType, action, resource: record._id, label, fields });
  const edited = changes.filter((name) => name !== "status");
  if (isNew) await save("CREATED", changes);
  else if (edited.length) await save("UPDATED", edited);
  if (!isNew && record.status !== before) await save(stateActions[record.status], ["status"]);
}

/* ---------- Areas ---------- */

async function presentZones(zones) {
  const ids = zones.map(({ _id }) => _id), now = new Date();
  const [slots, checkouts] = await Promise.all([
    DeliverySlot.aggregate([{ $match: { zone: { $in: ids }, status: "active", startsAt: { $gt: now } } }, { $group: { _id: "$zone", count: { $sum: 1 } } }]),
    CheckoutSession.aggregate([{ $match: { zone: { $in: ids }, status: "HELD", expiresAt: { $gt: now } } }, { $group: { _id: "$zone", count: { $sum: 1 } } }]),
  ]);
  const countIn = (rows, id) => rows.find((row) => String(row._id) === String(id))?.count ?? 0;
  return zones.map((zone) => ({
    id: String(zone._id), name: zone.name, state: zone.status, postalCodes: zone.postalCodes, city: zone.city, stateName: zone.stateName,
    baseFeeMinor: zone.baseFeeMinor, minimumSubtotalMinor: zone.minimumSubtotalMinor, freeDeliveryFromMinor: zone.freeDeliveryFromMinor,
    leadTimeMinutes: zone.leadTimeMinutes, deliveryDays: zone.deliveryDays, closedDates: zone.closedDates, paused: zone.paused, pauseNote: zone.pauseNote, codAvailable: zone.codAvailable !== false,
    upcomingSlots: countIn(slots, zone._id), openCheckouts: countIn(checkouts, zone._id), version: zone.__v ?? 0, createdAt: zone.createdAt, updatedAt: zone.updatedAt,
  }));
}

export async function listZones({ q, state, page, limit }) {
  const pattern = q && { $regex: escapePattern(q), $options: "i" };
  const filter = { status: state ?? { $ne: "archived" }, ...(q && { $or: /^\d{6}$/.test(q) ? [{ postalCodes: q }] : [{ name: pattern }, { city: pattern }] }) };
  const [zones, total] = await Promise.all([DeliveryZone.find(filter).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(), DeliveryZone.countDocuments(filter)]);
  return { data: await presentZones(zones), meta: pageMeta(page, limit, total) };
}

export const getZone = async (id) => (await presentZones([(await loadRecord(DeliveryZone, id)).toObject()]))[0];

/** Names the PIN codes that another active area has already. The unique index refuses them in any case. */
async function requireFreePins(zone, session) {
  if (zone.status !== "active") return;
  const other = await DeliveryZone.findOne({ _id: { $ne: zone._id }, status: "active", postalCodes: { $in: zone.postalCodes } }).select("name postalCodes").session(session).lean();
  if (!other) return;
  const shared = other.postalCodes.filter((code) => zone.postalCodes.includes(code));
  throw overlapping(`${shared.slice(0, 5).join(", ")}${shared.length > 5 ? ` and ${shared.length - 5} more` : ""} already ${shared.length === 1 ? "belongs" : "belong"} to the active area “${other.name}”.`);
}
const overlapping = (message, cause) => new AppError(409, "PIN_OVERLAP", message, [{ field: "body.postalCodes", message }], cause);

export async function saveZone(id, { version, state, endCheckouts: consent, ...fields }, context) {
  try {
    const { zone, affected } = await commerceTransaction(async (session) => {
      const record = id ? await loadRecord(DeliveryZone, id, version, session) : new DeliveryZone({ createdBy: context.actor });
      const { isNew, status: before, paused } = record, pins = [...record.postalCodes ?? []];
      assign(record, { ...fields, status: state });
      await checkRecord(record);
      const changes = changedFields(record);
      if (!isNew && !changes.length) return { zone: record._id };
      await requireFreePins(record, session);
      const closed = (before === "active" && record.status !== "active") || (!paused && record.paused);
      const removed = pins.filter((code) => !record.postalCodes.includes(code));
      const concerned = isNew ? null : closed ? { zone: record._id } : removed.length ? { zone: record._id, "address.postalCode": { $in: removed } } : null;
      if (concerned) await requireConsent(concerned, consent, session);
      record.updatedBy = context.actor;
      await record.save({ session });
      await recordChange(session, context, { resourceType: "DELIVERY_ZONE", record, label: record.name, isNew, before, changes });
      return { zone: record._id, affected: concerned };
    });
    if (affected) await endCheckouts(affected, "DELIVERY_UNAVAILABLE", context);
    return await getZone(zone);
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.postalCodes) throw overlapping("Another active area already has one of these PIN codes.", error);
    throw error;
  }
}

/* ---------- Slots ---------- */

async function presentSlots(slots) {
  const zones = new Map((await DeliveryZone.find({ _id: { $in: slots.map(({ zone }) => zone).filter(Boolean) } }).select("name status paused").lean()).map((zone) => [String(zone._id), zone]));
  const now = new Date();
  return slots.map((slot) => {
    const zone = zones.get(String(slot.zone)), free = freeCapacity(slot);
    return {
      id: String(slot._id), zone: zone ? { id: String(zone._id), name: zone.name, state: zone.status, paused: zone.paused } : null, date: slot.date, startTime: timeOf(slot.startsAt), endTime: timeOf(slot.endsAt),
      startsAt: slot.startsAt, endsAt: slot.endsAt, cutoffAt: slot.cutoffAt, capacity: slot.capacity, held: slot.heldCapacity, committed: slot.committedCapacity, available: free,
      surchargeMinor: slot.surchargeMinor, state: slot.status, phase: slot.status !== "active" ? slot.status : slot.endsAt <= now ? "past" : slot.cutoffAt <= now ? "closed" : free ? "open" : "full",
      version: slot.__v ?? 0, createdAt: slot.createdAt, updatedAt: slot.updatedAt,
    };
  });
}

export async function listSlots({ q, zoneId, date, view, page, limit }) {
  const now = new Date();
  const filter = {
    // Slots from before Phase 8 have no area until `db:delivery` ran, and lack the current fields.
    zone: zoneId ?? { $type: "objectId" }, ...(date && { date }),
    ...{
      upcoming: { status: { $ne: "archived" }, ...(!date && { endsAt: { $gt: now } }) }, past: { status: { $ne: "archived" }, endsAt: { $lte: now } },
      inactive: { status: "inactive" }, archived: { status: "archived" },
    }[view],
  };
  if (q && !zoneId) filter.zone = { $in: (await DeliveryZone.find({ name: { $regex: escapePattern(q), $options: "i" } }).select("_id").limit(200).lean()).map(({ _id }) => _id) };
  const direction = view === "past" ? -1 : 1;
  const [slots, total] = await Promise.all([DeliverySlot.find(filter).sort({ startsAt: direction, _id: direction }).skip((page - 1) * limit).limit(limit).lean(), DeliverySlot.countDocuments(filter)]);
  return { data: await presentSlots(slots), meta: pageMeta(page, limit, total) };
}

async function loadSlot(id, version, session) {
  const slot = await loadRecord(DeliverySlot, id, version, session);
  if (!slot.zone) throw new AppError(404, "SLOT_NOT_FOUND", "This delivery slot has no area yet. Run the delivery migration first.");
  return slot;
}
export const getSlot = async (id) => (await presentSlots([(await loadSlot(id)).toObject()]))[0];

async function openZone(id, session) {
  const zone = await DeliveryZone.findById(id).session(session).lean();
  if (!zone || zone.status === "archived") throw fieldError("zoneId", "Choose a delivery area from the list.");
  return zone;
}

/** The three moments of a window, from a date and clock times in India. */
function windowOf({ date, startTime, endTime, cutoffMinutes }, now = new Date()) {
  if (endTime <= startTime) throw fieldError("endTime", "The window must end after it starts, on the same day.");
  if (date > dayAfter(dayOf(now), farthestDays)) throw fieldError("date", "Choose a date within the next year.");
  const startsAt = momentOf(date, startTime);
  return { date, startsAt, endsAt: momentOf(date, endTime), cutoffAt: new Date(+startsAt - cutoffMinutes * 60_000) };
}

function requireOpen({ cutoffAt, date }, zone, now = new Date()) {
  if (cutoffAt <= now) throw fieldError("date", "Bookings for this window would already be closed. Choose a later one.");
  if (!deliversOn(zone, date)) throw fieldError("date", `“${zone.name}” has no deliveries on this date.`);
}

const sameWindow = (error) => {
  if (error.code !== 11000 || !error.keyPattern?.startsAt) return error;
  const message = "This area already has exactly this delivery window. It may be switched off or archived.";
  return new AppError(409, "CONFLICT", message, [{ field: "body.startTime", message }], error);
};

/**
 * Creates or changes one slot. Places that are held or taken are never touched: the capacity cannot
 * go below them, and the times stay once a customer relies on them.
 */
export async function saveSlot(id, { version, state, zoneId, endCheckouts: consent, ...input }, context) {
  try {
    const { slot, affected } = await commerceTransaction(async (session) => {
      const record = id ? await loadSlot(id, version, session) : new DeliverySlot({ zone: zoneId });
      const { isNew, status: before } = record, now = new Date(), taken = record.heldCapacity + record.committedCapacity;
      const zone = isNew ? await openZone(zoneId, session) : await DeliveryZone.findById(record.zone).session(session).lean();
      const timed = ["date", "startTime", "endTime", "cutoffMinutes"].some((field) => input[field] !== undefined);
      const { capacity, surchargeMinor } = input;
      if (timed) {
        const window = windowOf(isNew ? input : {
          date: record.date, startTime: timeOf(record.startsAt), endTime: timeOf(record.endsAt), cutoffMinutes: Math.round((record.startsAt - record.cutoffAt) / 60_000), ...input,
        }, now);
        const moved = isNew || +window.startsAt !== +record.startsAt || +window.endsAt !== +record.endsAt;
        if (moved && taken) throw new AppError(409, "SLOT_BOOKED", "Customers already have a place in this window, so its times cannot change. Switch it off and create another one.");
        record.set(window);
        if (moved || +window.cutoffAt > +now) requireOpen(window, zone, now);
      }
      if (capacity !== undefined && capacity < taken) {
        const message = `${taken} ${taken === 1 ? "place is" : "places are"} already taken. The capacity cannot be lower.`;
        throw new AppError(409, "SLOT_BOOKED", message, [{ field: "body.capacity", message }]);
      }
      assign(record, { capacity, surchargeMinor, status: state });
      await checkRecord(record);
      const changes = changedFields(record);
      if (!isNew && !changes.length) return { slot: record._id };
      if (!isNew && record.endsAt <= now && changes.some((name) => name !== "status")) throw new AppError(409, "SLOT_BOOKED", "This window is over. It stays as it was.");
      if (record.status === "archived" && record.committedCapacity && record.endsAt > now) {
        throw new AppError(409, "SLOT_BOOKED", "Orders are planned for this window. Switch it off to stop new bookings.");
      }
      const concerned = !isNew && before === "active" && record.status !== "active" ? { slot: record._id } : null;
      if (concerned) await requireConsent(concerned, consent, session);
      await record.save({ session });
      await recordChange(session, context, { resourceType: "DELIVERY_SLOT", record, label: `${zone?.name ?? "Area"} ${record.date} ${timeOf(record.startsAt)}`, isNew, before, changes });
      return { slot: record._id, affected: concerned };
    });
    if (affected) await endCheckouts(affected, "SLOT_UNAVAILABLE", context);
    return await getSlot(slot);
  } catch (error) {
    throw sameWindow(error);
  }
}

/**
 * Creates the same windows on several dates. Dates without deliveries and windows whose bookings
 * would already be closed are left out. A window that exists stays exactly as it is, even when it was
 * changed, switched off, or archived, so running it twice adds nothing.
 */
export function generateSlots({ zoneId, from, to, days, windows, capacity, surchargeMinor, cutoffMinutes }, context) {
  if (to < from) throw fieldError("to", "The last date cannot be before the first one.");
  return commerceTransaction(async (session) => {
    const zone = await openZone(zoneId, session), now = new Date(), planned = [];
    let skipped = 0;
    for (let date = from; date <= to; date = dayAfter(date, 1)) {
      if (!deliversOn({ ...zone, deliveryDays: zone.deliveryDays.filter((day) => days.includes(day)) }, date)) continue;
      for (const window of windows) {
        const slot = windowOf({ date, ...window, cutoffMinutes }, now);
        if (slot.cutoffAt <= now) skipped += 1;
        else planned.push(slot);
      }
      if (planned.length > maxGenerated) throw fieldError("to", `This would create more than ${maxGenerated} windows. Choose fewer dates.`);
    }
    const key = ({ startsAt, endsAt }) => `${+startsAt}-${+endsAt}`;
    const known = new Set((await DeliverySlot.find({ zone: zone._id, date: { $gte: from, $lte: to } }).select("startsAt endsAt").session(session).lean()).map(key));
    const missing = planned.filter((slot) => !known.has(key(slot)));
    if (missing.length) {
      await DeliverySlot.create(missing.map((slot) => ({ ...slot, zone: zone._id, capacity, surchargeMinor })), { session, ordered: true });
      await recordAudit(session, context, { resourceType: "DELIVERY_ZONE", action: "UPDATED", resource: zone._id, label: `${zone.name}: ${missing.length} slots from ${from} to ${to}`, fields: ["slots"] });
    }
    return { created: missing.length, existing: planned.length - missing.length, skipped };
  });
}
