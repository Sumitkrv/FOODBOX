import mongoose from "mongoose";
import { CheckoutSession, CouponRedemption, DeliverySlot, InventoryReservation, Order, SlotReservation } from "../models/index.js";
import { timeOf } from "../utils/india-time.js";
import { checkoutService, holdOperation } from "./checkout-holds.js";

const maxProblems = 200;

/**
 * Compares the numbers of every delivery slot with the records behind them, and every open checkout
 * with what it should hold. It only reads, and all queries see the database at the same moment.
 */
export async function checkDelivery({ now = new Date() } = {}) {
  const session = await mongoose.connection.getClient().startSession({ snapshot: true });
  try {
    const read = (query) => query.session(session).lean();
    const errors = [], notices = [], count = (map, id) => map.get(String(id)) ?? 0;
    const sums = async (model, match, slot, amount) => new Map((await model.aggregate([{ $match: match }, { $group: { _id: slot, sum: { $sum: amount } } }]).session(session)).map(({ _id, sum }) => [String(_id), sum]));
    const held = await sums(SlotReservation, { state: "HELD" }, "$slot", "$units");
    const committed = await sums(SlotReservation, { state: "COMMITTED" }, "$slot", "$units");
    // Orders from before Phase 8 have only the slot itself.
    const older = await sums(Order, { "delivery.slot": { $exists: true }, slotReservation: { $exists: false }, status: { $ne: "cancelled" }, stockState: { $ne: "released" } }, "$delivery.slot", 1);
    const slots = await read(DeliverySlot.find());
    let waiting = 0;
    for (const slot of slots) {
      if (!Number.isInteger(slot.committedCapacity)) { waiting += 1; continue; }
      const reference = `${slot.date} ${timeOf(slot.startsAt)}`, report = (code, message) => errors.push({ code, slotId: String(slot._id), reference, message });
      const open = count(held, slot._id), taken = count(committed, slot._id) + count(older, slot._id);
      if (slot.heldCapacity !== open) report("HELD_DIFFERS", `The slot says ${slot.heldCapacity} held places, the records say ${open}.`);
      if (slot.committedCapacity !== taken) report("COMMITTED_DIFFERS", `The slot says ${slot.committedCapacity} places of orders, the records say ${taken}.`);
      if (Math.min(slot.heldCapacity, slot.committedCapacity) < 0 || slot.heldCapacity + slot.committedCapacity > slot.capacity) report("OVERBOOKED", `${slot.heldCapacity + slot.committedCapacity} places are taken, but the capacity is ${slot.capacity}.`);
    }
    if (waiting) notices.push({ code: "MIGRATION_WAITING", message: `${waiting} slots have their former form. Run db:delivery.` });

    const checkouts = await read(CheckoutSession.find({ status: "HELD" }).select("inventoryReservation slotReservation couponRedemption expiresAt"));
    for (const checkout of checkouts) {
      const parts = [
        ["ingredients", await read(InventoryReservation.findById(checkout.inventoryReservation).select("state"))],
        ["place in the slot", await read(SlotReservation.findById(checkout.slotReservation).select("state"))],
        ...(checkout.couponRedemption ? [["use of the coupon", await read(CouponRedemption.findById(checkout.couponRedemption).select("state"))]] : []),
      ].filter(([, record]) => record?.state !== "HELD");
      if (parts.length) errors.push({ code: "CHECKOUT_INCOMPLETE", checkoutId: String(checkout._id), message: `This open checkout does not hold its ${parts.map(([name]) => name).join(" and ")}.` });
      if (checkout.expiresAt <= now) notices.push({ code: "OVERDUE_CHECKOUT", checkoutId: String(checkout._id), message: `This checkout ended on ${checkout.expiresAt.toISOString()} and has not been released yet.` });
    }
    // The other direction: something is held, but no open checkout owns it.
    const open = new Set(checkouts.map(({ _id }) => String(_id))), operations = new Set([...open].map(holdOperation));
    for (const { _id, checkout } of await read(SlotReservation.find({ state: "HELD" }).select("checkout"))) if (!open.has(String(checkout))) errors.push({ code: "HOLD_WITHOUT_CHECKOUT", message: `Place ${_id} is held for a checkout that is not open.` });
    for (const { operationId } of await read(InventoryReservation.find({ state: "HELD", service: checkoutService }).select("operationId"))) if (!operations.has(operationId)) errors.push({ code: "HOLD_WITHOUT_CHECKOUT", message: `Ingredients are held for ${operationId}, which is not open.` });
    return { checkedAt: now, ok: !errors.length, slots: slots.length, openCheckouts: checkouts.length, errorCount: errors.length, noticeCount: notices.length, errors: errors.slice(0, maxProblems), notices: notices.slice(0, maxProblems) };
  } finally {
    await session.endSession();
  }
}
