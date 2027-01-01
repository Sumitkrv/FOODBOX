import { randomBytes } from "node:crypto";
import { Ingredient, StockBatch, StockMovement, Supplier } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayEnd, dayOf, dayStart } from "../utils/india-time.js";
import { batchTransitions } from "../utils/stock-fields.js";
import { fromMilli, stockMilli, units } from "../utils/units.js";
import { fieldError } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { invalidateBlockedHolds } from "./hold-sweep.js";
import { flagBlockedOrders } from "./order-lifecycle.js";
import { stockTransaction } from "./stock-changes.js";
import { fingerprintOf, moveStock, requireSameRequest } from "./stock-ledger.js";
import { shareOfCost } from "./stock-valuation.js";

/*
 * What an administrator can do with a batch. Each request carries an operation key. A repeated
 * request with the same key changes nothing and gets the first result.
 */

const newReference = (day) => `FB-${day.replaceAll("-", "").slice(2)}-${randomBytes(4).toString("hex").toUpperCase()}`;
const operationOf = (key) => `admin:${key}`;
const amountText = (milli, unit) => `${fromMilli(milli)} ${unit}`;

/** Turns what was typed into stock units, or names the field that is wrong. */
function readQuantity(amount, unit, ingredient, options) {
  if (units[unit].base !== ingredient.baseUnit) throw fieldError("unit", `${ingredient.name} is measured in ${ingredient.baseUnit}. ${unit} cannot be converted to that.`);
  try {
    return stockMilli(amount, unit, options);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw fieldError("quantity", error.message);
  }
}

function checkDates({ receivedOn, manufacturedOn, expiresOn }, ingredient, now) {
  if (receivedOn > dayOf(now)) throw fieldError("receivedOn", "The delivery date cannot be in the future.");
  if (manufacturedOn && manufacturedOn > receivedOn) throw fieldError("manufacturedOn", "It cannot be made after it was delivered.");
  if (!expiresOn && ingredient.expiryPolicy === "tracked") {
    throw fieldError("expiresOn", `Enter the date from the package. ${ingredient.name} is recorded as an ingredient that expires.`);
  }
  if (expiresOn && manufacturedOn && expiresOn < manufacturedOn) throw fieldError("expiresOn", "It cannot expire before it was made.");
  if (expiresOn && dayEnd(expiresOn) <= now) throw fieldError("expiresOn", "This stock has already expired and cannot be received.");
}

export async function receiveStock({ key, ...input }, context) {
  const operationId = operationOf(key), fingerprint = fingerprintOf(["receive", Object.entries(input).filter(([, value]) => value !== undefined).sort(([a], [b]) => a < b ? -1 : 1)]);
  const { ingredientId, supplierId, reference, quantity, unit, receivedOn, expiresOn, ...facts } = input;
  try {
    const { batch, replayed } = await stockTransaction(async (session) => {
      const previous = await StockBatch.findOne({ operationId }).session(session);
      if (previous) {
        requireSameRequest(previous, fingerprint);
        return { batch: previous, replayed: true };
      }
      const now = new Date();
      const ingredient = await Ingredient.findById(ingredientId).session(session).lean();
      if (!ingredient?.active) throw fieldError("ingredientId", ingredient ? `${ingredient.name} is archived. Activate it before receiving stock.` : "Choose an ingredient from the list.");
      if (supplierId && !(await Supplier.findById(supplierId).select("active").session(session).lean())?.active) throw fieldError("supplierId", "Choose an active supplier.");
      const milli = readQuantity(quantity, unit, ingredient);
      const day = receivedOn ?? dayOf(now);
      checkDates({ ...facts, receivedOn: day, expiresOn }, ingredient, now);
      const batch = new StockBatch({
        ...facts, reference: reference ?? newReference(day), ingredient: ingredient._id, supplier: supplierId, operationId, fingerprint, unit: ingredient.baseUnit,
        receivedMilli: milli, onHandMilli: milli, receivedAt: day === dayOf(now) ? now : dayStart(day),
        ...(expiresOn && { expiresOn, expiresAt: dayEnd(expiresOn) }), createdBy: context.actor, updatedBy: context.actor,
      });
      await batch.save({ session });
      await StockMovement.create([{
        type: "RECEIPT", batch: batch._id, ingredient: ingredient._id, unit: batch.unit, onHandDeltaMilli: milli, reservedDeltaMilli: 0,
        onHandBeforeMilli: 0, onHandAfterMilli: milli, reservedBeforeMilli: 0, reservedAfterMilli: 0, operationId, fingerprint, reason: facts.note?.slice(0, 300), actor: context.actor, requestId: context.requestId,
      }], { session });
      await recordAudit(session, { ...context, operationId }, { resourceType: "STOCK", action: "RECEIVED", resource: batch._id, label: `${ingredient.name} ${batch.reference}` });
      return { batch, replayed: false };
    }, ({ batch: { ingredient } }) => [ingredient]);
    return { id: String(batch._id), replayed };
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.reference) throw error;
    throw new AppError(409, "CONFLICT", "Another batch already uses this reference.", [{ field: "body.reference", message: "Another batch already uses this reference." }], error);
  }
}

/** Loads the batch for a change, or reports that the same request was already done. */
async function startChange(id, version, { operationId, fingerprint }, session) {
  const previous = await StockMovement.findOne({ operationId }).session(session).lean();
  if (previous) {
    requireSameRequest(previous, fingerprint);
    return { replayed: true, batch: { _id: previous.batch, ingredient: previous.ingredient } };
  }
  const batch = await StockBatch.findById(id).session(session).lean();
  if (!batch) throw new AppError(404, "NOT_FOUND", "This batch was not found.");
  if (batch.__v !== version) throw new AppError(409, "BATCH_CHANGED", "The stock of this batch changed in the meantime. Check the new numbers and try again.");
  return { batch, ingredient: await Ingredient.findById(batch.ingredient).session(session).lean() };
}

const reasonText = { COUNT: "Counted by hand", FOUND: "Stock found", MISSING: "Stock missing", DAMAGED: "Stock damaged", WASTE: "Stock thrown away" };

/** Corrects the stock on hand. Reserved stock is never taken away silently. */
export async function adjustBatch(id, { key, version, ...input }, context) {
  const operation = { operationId: operationOf(key), fingerprint: fingerprintOf(["adjust", String(id), version, input.type, String(input.quantity), input.unit, input.wasteReason ?? null, input.reason]) };
  await stockTransaction(async (session) => {
    const { batch, ingredient, replayed } = await startChange(id, version, operation, session);
    if (replayed) return { batch };
    if (batch.status === "ARCHIVED") throw new AppError(409, "BATCH_CLOSED", "This batch is archived and cannot change any more.");
    const milli = readQuantity(input.quantity, input.unit, ingredient, { allowZero: input.type === "COUNT" });
    const delta = { COUNT: milli - batch.onHandMilli, FOUND: milli }[input.type] ?? -milli;
    if (!delta) throw fieldError("quantity", "This is already the recorded quantity.");
    if (batch.onHandMilli + delta < 0) throw fieldError("quantity", `Only ${amountText(batch.onHandMilli, batch.unit)} is recorded in this batch.`);
    if (batch.onHandMilli + delta < batch.reservedMilli) {
      throw new AppError(409, "STOCK_RESERVED", `${amountText(batch.reservedMilli, batch.unit)} of this batch is reserved. Quarantine the batch and give those orders other stock first.`);
    }
    const waste = input.type === "WASTE";
    const wasteCostMinor = waste ? shareOfCost(batch.costMinor, milli, batch.receivedMilli) : null;
    const moved = await moveStock(session, {
      batch: id, type: waste ? "WASTE" : delta > 0 ? "POSITIVE_ADJUSTMENT" : "NEGATIVE_ADJUSTMENT", onHandDelta: delta, ...operation,
      reason: `${reasonText[input.type]}: ${input.reason}`.slice(0, 300), ...(waste && { wasteReason: input.wasteReason, ...(wasteCostMinor !== null && { wasteCostMinor }) }),
    }, context);
    if (!moved) throw fieldError("quantity", "This quantity does not fit the batch.");
    await recordAudit(session, { ...context, operationId: operation.operationId }, { resourceType: "STOCK", action: waste ? "WASTED" : "ADJUSTED", resource: batch._id, label: `${ingredient.name} ${batch.reference}`, fields: ["onHand"] });
    return { batch };
  }, ({ batch }) => [batch.ingredient]);
}

const statusActions = { AVAILABLE: "REOPENED", QUARANTINED: "QUARANTINED", RECALLED: "RECALLED", ARCHIVED: "ARCHIVED" };

/**
 * Changes whether a batch may be used. Quarantine and recall take effect first, in one transaction.
 * After that, holds on the batch end one by one. If the process stops in between, the background job
 * continues, and until then no hold on this batch can be committed or issued.
 */
export async function changeBatchStatus(id, { key, version, status, reason }, context) {
  const operation = { operationId: operationOf(key), fingerprint: fingerprintOf(["status", String(id), version, status, reason]) };
  await stockTransaction(async (session) => {
    const { batch, ingredient, replayed } = await startChange(id, version, operation, session);
    if (replayed) return { batch };
    if (!batchTransitions[batch.status].includes(status)) {
      throw new AppError(409, "INVALID_BATCH_STATUS", batch.status === "RECALLED" ? "A recalled batch can never be used again." : `A batch that is ${batch.status.toLowerCase()} cannot become ${status.toLowerCase()}.`);
    }
    if (status === "AVAILABLE" && batch.expiresAt && batch.expiresAt <= new Date()) throw new AppError(409, "INVALID_BATCH_STATUS", "This batch has expired and cannot be used again.");
    if (status === "ARCHIVED" && batch.onHandMilli > 0) throw new AppError(409, "BATCH_NOT_EMPTY", `${amountText(batch.onHandMilli, batch.unit)} is still on hand. Record what happened to it first.`);
    await moveStock(session, {
      batch: id, type: { QUARANTINED: "QUARANTINE", RECALLED: "RECALL" }[status] ?? "STATUS_CHANGE", reason, ...operation,
      set: { status, statusReason: reason, statusChangedAt: new Date() },
    }, context);
    await recordAudit(session, { ...context, operationId: operation.operationId }, { resourceType: "BATCH", action: statusActions[status], resource: batch._id, label: `${ingredient.name} ${batch.reference}`, fields: ["status"] });
    return { batch };
  }, ({ batch }) => [batch.ingredient]);
  if (["QUARANTINED", "RECALLED"].includes(status)) {
    await invalidateBlockedHolds({ batch: id, reason: `The batch was ${status === "RECALLED" ? "recalled" : "put in quarantine"}.`, context });
    await flagBlockedOrders({ batch: id });
  }
}
