import mongoose from "mongoose";
import { Ingredient, InventoryReservation, StockBatch, StockMovement } from "../models/index.js";
import { holdingStates } from "../utils/stock-fields.js";
import { fromMilli, isCounted } from "../utils/units.js";
import { blockOf } from "./stock-allocation.js";

const maxProblems = 200;

/**
 * Compares every balance with the ledger and with the reservations. It only reads. All queries see
 * the database at the same moment, so a change during the check cannot look like an error.
 * A difference is reported and never repaired here. It means that something changed the database
 * outside the application. An adjustment cannot remove it, because it changes balance and ledger alike.
 */
export async function checkStock({ now = new Date() } = {}) {
  const session = await mongoose.connection.getClient().startSession({ snapshot: true });
  try {
    const read = (query) => query.session(session).lean();
    const batches = await read(StockBatch.find().select("reference ingredient unit onHandMilli reservedMilli receivedMilli status expiresAt"));
    const ledger = new Map((await StockMovement.aggregate([
      { $group: { _id: "$batch", onHand: { $sum: "$onHandDeltaMilli" }, reserved: { $sum: "$reservedDeltaMilli" }, receipts: { $sum: { $cond: [{ $eq: ["$type", "RECEIPT"] }, 1, 0] } } } },
    ]).session(session)).map((row) => [String(row._id), row]));
    const held = new Map((await InventoryReservation.aggregate([
      { $match: { state: { $in: holdingStates } } }, { $unwind: "$allocations" }, { $group: { _id: "$allocations.batch", reserved: { $sum: "$allocations.quantityMilli" }, reservations: { $sum: 1 } } },
    ]).session(session)).map((row) => [String(row._id), row]));
    const broken = await read(StockMovement.find({ $expr: { $or: [
      { $ne: [{ $add: ["$onHandBeforeMilli", "$onHandDeltaMilli"] }, "$onHandAfterMilli"] }, { $ne: [{ $add: ["$reservedBeforeMilli", "$reservedDeltaMilli"] }, "$reservedAfterMilli"] },
      { $lt: ["$onHandAfterMilli", 0] }, { $lt: ["$reservedAfterMilli", 0] }, { $gt: ["$reservedAfterMilli", "$onHandAfterMilli"] },
    ] } }).select("batch").limit(maxProblems));
    const overdue = await read(InventoryReservation.find({ state: "HELD", expiresAt: { $lte: now } }).select("operationId expiresAt").limit(maxProblems));
    const nonExpiring = new Set((await read(Ingredient.find({ expiryPolicy: "non-expiring" }).select("_id"))).map(({ _id }) => String(_id)));

    const errors = [], notices = [];
    const known = new Set(batches.map(({ _id }) => String(_id)));
    for (const { _id, reference, ingredient, unit, onHandMilli, reservedMilli, ...batch } of batches) {
      const id = String(_id), text = (milli) => `${fromMilli(milli)} ${unit}`;
      const report = (code, message) => errors.push({ code, batchId: id, reference, message });
      const { onHand = 0, reserved = 0, receipts = 0 } = ledger.get(id) ?? {};
      const promised = held.get(id)?.reserved ?? 0;
      if (![onHandMilli, reservedMilli].every(Number.isSafeInteger) || onHandMilli < 0 || reservedMilli < 0) report("IMPOSSIBLE_QUANTITY", "A balance is negative or not a whole number of stock units.");
      if (reservedMilli > onHandMilli) report("RESERVED_ABOVE_STOCK", `${text(reservedMilli)} is reserved, but only ${text(onHandMilli)} is on hand.`);
      if (isCounted(unit) && (onHandMilli % 1000 || reservedMilli % 1000)) report("PARTIAL_PIECE", "Pieces and packs must be whole.");
      if (receipts !== 1) report("RECEIPT_MISSING", `The ledger has ${receipts} receipts for this batch.`);
      if (onHand !== onHandMilli) report("LEDGER_DIFFERS", `The batch says ${text(onHandMilli)} on hand, the movements add up to ${text(onHand)}.`);
      if (reserved !== reservedMilli) report("LEDGER_RESERVED_DIFFERS", `The batch says ${text(reservedMilli)} reserved, the movements add up to ${text(reserved)}.`);
      if (promised !== reservedMilli) report("RESERVATIONS_DIFFER", `The batch says ${text(reservedMilli)} reserved, open reservations hold ${text(promised)}.`);
      const block = promised ? blockOf(batch, { nonExpiring: nonExpiring.has(String(ingredient)), until: now }) : null;
      if (block) notices.push({ code: "BLOCKED_ALLOCATION", batchId: id, reference, message: `${text(promised)} is promised from a batch that may not be used (${block.toLowerCase().replaceAll("_", " ")}).` });
    }
    for (const id of new Set([...ledger.keys(), ...held.keys()])) if (!known.has(id)) errors.push({ code: "BATCH_MISSING", batchId: id, message: "Movements or reservations point to a batch that does not exist." });
    for (const { _id, batch } of broken) errors.push({ code: "MOVEMENT_INVALID", batchId: String(batch), message: `Movement ${_id} does not add up.` });
    for (const { _id, expiresAt } of overdue) notices.push({ code: "OVERDUE_HOLD", reservationId: String(_id), message: `This hold ended on ${expiresAt.toISOString()} and has not been released yet.` });
    return {
      checkedAt: now, ok: errors.length === 0, batches: batches.length, movements: await StockMovement.countDocuments().session(session), openReservations: await InventoryReservation.countDocuments({ state: { $in: holdingStates } }).session(session),
      errorCount: errors.length, noticeCount: notices.length, errors: errors.slice(0, maxProblems), notices: notices.slice(0, maxProblems),
    };
  } finally {
    await session.endSession();
  }
}
