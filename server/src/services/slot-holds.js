import { DeliverySlot, SlotReservation } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { unitsPerOrder } from "../utils/delivery-fields.js";

/*
 * The only functions that change the held and committed places of a delivery slot. Each one joins the
 * caller's transaction. The database checks the capacity in the same step that changes the numbers,
 * so two checkouts can never take the last place together.
 */

function requireTransaction(session) {
  if (!session?.inTransaction()) throw new Error("A place in a delivery slot needs a transaction.");
}

const inconsistent = () => new AppError(409, "BOOKING_INCONSISTENT", "The places of this delivery slot do not add up. Run the delivery check before changing it.");

/** Holds one place for a checkout that is being prepared. */
export async function holdSlot({ slot, checkout, user, expiresAt }, session) {
  requireTransaction(session);
  const taken = await DeliverySlot.updateOne({
    _id: slot, status: "active", cutoffAt: { $gt: new Date() },
    $expr: { $lte: [{ $add: ["$heldCapacity", "$committedCapacity", unitsPerOrder] }, "$capacity"] },
  }, { $inc: { heldCapacity: unitsPerOrder } }, { session });
  if (!taken.modifiedCount) throw new AppError(409, "SLOT_UNAVAILABLE", "That delivery window just filled up. Choose another one.");
  const [reservation] = await SlotReservation.create([{ slot, checkout, user, units: unitsPerOrder, expiresAt }], { session });
  return reservation;
}

/** Moves the numbers of the slot from one side to the other, or takes them away. */
async function move(reservation, change, session) {
  const [from] = Object.keys(change);
  const moved = await DeliverySlot.updateOne({ _id: reservation.slot, [from]: { $gte: reservation.units } },
    { $inc: Object.fromEntries(Object.entries(change).map(([field, sign]) => [field, sign * reservation.units])) }, { session });
  if (!moved.modifiedCount) throw inconsistent();
}

/** The place now belongs to an order. */
export async function commitSlot(id, { order }, session) {
  requireTransaction(session);
  const reservation = await SlotReservation.findById(id).session(session);
  if (reservation?.state === "COMMITTED" && String(reservation.order) === String(order)) return reservation;
  if (reservation?.state !== "HELD") throw new AppError(409, "RESERVATION_CLOSED", "This place in the delivery slot is no longer held.");
  await move(reservation, { heldCapacity: -1, committedCapacity: 1 }, session);
  reservation.set({ state: "COMMITTED", order, committedAt: new Date() });
  return reservation.save({ session });
}

/** Gives a held or committed place back. One that already ended gives nothing back twice. */
export async function releaseSlot(id, { state = "RELEASED", reason }, session) {
  requireTransaction(session);
  const reservation = await SlotReservation.findById(id).session(session);
  if (!reservation) throw inconsistent();
  if (!["HELD", "COMMITTED"].includes(reservation.state)) return reservation;
  await move(reservation, { [reservation.state === "HELD" ? "heldCapacity" : "committedCapacity"]: -1 }, session);
  reservation.set({ state, releasedAt: new Date(), reason });
  return reservation.save({ session });
}

/** Orders from before Phase 8 have no reservation record, only the slot. */
export async function releaseOlderBooking(slot, session) {
  requireTransaction(session);
  const change = (field) => DeliverySlot.collection.updateOne({ _id: slot, [field]: { $gt: 0 } }, { $inc: { [field]: -1 } }, { session });
  // Until `db:delivery` ran, the number has its former name.
  if (!(await change("committedCapacity")).modifiedCount && !(await change("bookedCount")).modifiedCount) throw inconsistent();
}
