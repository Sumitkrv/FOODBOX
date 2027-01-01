import { InventoryReservation, StockBatch } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { reservationTransitions } from "../utils/stock-fields.js";
import { recordAudit } from "./audit.js";
import { blockOf, loadUsable, nonExpiringAmong, planAllocations, usableFilter } from "./stock-allocation.js";
import { stockTransaction } from "./stock-changes.js";
import { fingerprintOf, moveStock, requireSameRequest } from "./stock-ledger.js";
import { calculateIngredientRequirements } from "./stock-requirements.js";

/*
 * Reservations set stock aside before it leaves the shelf. No route calls these functions with
 * quantities: checkout and orders pass the choice of a customer, and the need is worked out here.
 *
 * Every function takes an optional `session`. With one, it joins the caller's transaction, and the
 * caller reports the change with `stockChanged` after the commit. Without one, it runs its own.
 */

const run = (session, ingredientsOf, work) => session ? work(session) : stockTransaction(work, ingredientsOf);
const ingredientsOf = ({ reservation }) => reservation.requirements.map(({ ingredient }) => ingredient);
const closed = (message) => new AppError(409, "RESERVATION_CLOSED", message);
const inconsistent = () => new AppError(409, "STOCK_INCONSISTENT", "The stock records of a batch do not add up. Run the stock check before changing it.");
const latest = (...dates) => new Date(Math.max(...dates.filter(Boolean).map(Number)));

async function load(id, session) {
  const reservation = await InventoryReservation.findById(id).session(session);
  if (!reservation) throw new AppError(404, "NOT_FOUND", "This reservation was not found.");
  return reservation;
}

const recorded = (reservation, state, operationId) => reservation.history.some((entry) => entry.state === state && entry.operationId === operationId);

/** Moves a reservation to its next state, or explains why the policy does not allow it. */
async function advance(session, reservation, state, { operationId, reason, at = new Date(), stamp, ...fields }, { actor, service, requestId }) {
  if (!reservationTransitions[reservation.state].includes(state)) {
    throw closed(`A reservation that is ${reservation.state.toLowerCase()} cannot become ${state.toLowerCase()}.`);
  }
  reservation.set({ state, ...fields, ...(stamp && { [stamp]: at }), ...(reason && { reason }) });
  reservation.history.push({ state, at, operationId, actor, service, reason });
  await reservation.save({ session });
  await recordAudit(session, { actor, service, requestId, operationId }, { resourceType: "RESERVATION", action: state, resource: reservation._id, label: reservation.operationId });
}

/** Allocations that can no longer be used, each with the reason. */
export async function blockedAllocations(reservation, session, until = new Date()) {
  const batches = await StockBatch.find({ _id: { $in: reservation.allocations.map(({ batch }) => batch) } }).select("reference ingredient status expiresAt").session(session).lean();
  const nonExpiring = new Set((await nonExpiringAmong(batches.map(({ ingredient }) => ingredient), session)).map(String));
  return batches.map((batch) => ({ batch, block: blockOf(batch, { nonExpiring: nonExpiring.has(String(batch.ingredient)), until }) })).filter(({ block }) => block);
}

async function requireUsable(reservation, session, until) {
  const [blocked] = await blockedAllocations(reservation, session, until);
  if (!blocked) return;
  const why = { EXPIRED: "has expired or expires too early", QUARANTINED: "is in quarantine", RECALLED: "was recalled", ARCHIVED: "was archived", EXPIRY_UNKNOWN: "has no confirmed expiry" }[blocked.block];
  throw new AppError(409, "BATCH_BLOCKED", `Batch ${blocked.batch.reference} ${why}. Choose other stock for this reservation or cancel it.`);
}

/** Gives the reserved part of every batch back. The stock on the shelf does not change. */
async function giveBack(session, reservation, { operationId, reason }, context) {
  for (const { batch, quantityMilli } of reservation.allocations) {
    if (!await moveStock(session, { batch, type: "RELEASE", reservedDelta: -quantityMilli, reservation: reservation._id, operationId, reason }, context)) throw inconsistent();
  }
}

async function setAside(session, reservation, allocations, { until, nonExpiring, operationId, reason }, context) {
  for (const { batch, quantityMilli } of allocations) {
    // The plan came from the same transaction. This condition repeats the rule at the moment of writing.
    const guard = usableFilter(until, [...nonExpiring]);
    if (!await moveStock(session, { batch, guard, type: "RESERVATION", reservedDelta: quantityMilli, reservation: reservation._id, operationId, reason }, context)) {
      throw new AppError(409, "STOCK_UNAVAILABLE", "Stock changed. Review your selection and try again.");
    }
  }
}

/* ---------- Lifecycle ---------- */

/**
 * Holds everything that the selections need, or nothing. `selections` names products, serving sizes,
 * extras, and counts. `neededUntil` is when the food must still be usable, such as the end of a delivery window.
 * The hold ends at `expiresAt`, or after `ttlSeconds`.
 */
export function reserveInventory({ operationId, service, owner, selections, neededUntil, ttlSeconds, expiresAt }, context = {}, session) {
  const choice = selections.map(({ mealKit, sku, quantity, addOns = [] }) => [
    String(mealKit), sku, quantity, addOns.map(({ code, quantity: count }) => [code, count]).sort(([a], [b]) => a < b ? -1 : 1),
  ]);
  const fingerprint = fingerprintOf([service, owner ? String(owner) : null, choice, neededUntil ? +neededUntil : null]);
  const by = { service, ...context };
  return run(session, ingredientsOf, async (active) => {
    const previous = await InventoryReservation.findOne({ operationId }).session(active);
    if (previous) {
      requireSameRequest(previous, fingerprint);
      return { reservation: previous, replayed: true };
    }
    const now = new Date(), until = latest(now, neededUntil);
    const { lines, requirements } = await calculateIngredientRequirements(selections, active);
    const { batches, nonExpiring } = await loadUsable(requirements.map(({ ingredient }) => ingredient), until, active);
    const { allocations, shortages } = planAllocations(requirements, batches, { nonExpiring, until });
    if (shortages.length) throw new AppError(409, "STOCK_UNAVAILABLE", "There is not enough stock for this selection right now.");
    const reservation = new InventoryReservation({
      operationId, fingerprint, service, owner, lines, requirements, allocations, neededUntil, expiresAt: expiresAt ?? new Date(+now + ttlSeconds * 1000),
      history: [{ state: "HELD", at: now, operationId, actor: by.actor, service: by.service }],
    });
    await setAside(active, reservation, allocations, { until, nonExpiring, operationId }, by);
    await reservation.save({ session: active });
    await recordAudit(active, { ...by, operationId }, { resourceType: "RESERVATION", action: "CREATED", resource: reservation._id, label: operationId });
    return { reservation, replayed: false };
  });
}

/** Assigns a hold to something that will really be packed. An expired or blocked hold is refused. */
export function commitReservation(id, { operationId, order }, context, session) {
  return run(session, ingredientsOf, async (active) => {
    const reservation = await load(id, active);
    if (recorded(reservation, "COMMITTED", operationId)) return { reservation, replayed: true };
    const now = new Date();
    if (reservation.state === "HELD") {
      if (reservation.expiresAt <= now) throw new AppError(409, "RESERVATION_EXPIRED", "This hold has expired. Reserve the stock again.");
      await requireUsable(reservation, active, latest(now, reservation.neededUntil));
    }
    await advance(active, reservation, "COMMITTED", { operationId, order, at: now, stamp: "committedAt" }, context);
    return { reservation, replayed: false };
  });
}

/** The ingredients leave the shelf for a box. This lowers both the stock on hand and the reserved stock. */
export function consumeReservation(id, { operationId }, context, session) {
  return run(session, ingredientsOf, async (active) => {
    const reservation = await load(id, active);
    if (recorded(reservation, "CONSUMED", operationId)) return { reservation, replayed: true };
    const now = new Date();
    if (reservation.state === "COMMITTED") {
      await requireUsable(reservation, active, now);
      for (const { batch, quantityMilli } of reservation.allocations) {
        const moved = await moveStock(active, {
          batch, guard: { status: "AVAILABLE" }, type: "CONSUMPTION", onHandDelta: -quantityMilli, reservedDelta: -quantityMilli, reservation: reservation._id, operationId,
        }, context);
        if (!moved) throw inconsistent();
      }
    }
    await advance(active, reservation, "CONSUMED", { operationId, at: now, stamp: "consumedAt" }, context);
    return { reservation, replayed: false };
  });
}

/** Ends a reservation without using the stock. One that already ended keeps its state and gives nothing back twice. */
function end(id, state, { operationId, reason, onlyIf = () => true }, context, session) {
  return run(session, ingredientsOf, async (active) => {
    const reservation = await load(id, active);
    if (["RELEASED", "EXPIRED", "INVALIDATED"].includes(reservation.state) || !onlyIf(reservation)) return { reservation, replayed: true };
    if (reservation.state === "CONSUMED") throw closed("These ingredients were already issued and are not on the shelf any more.");
    await giveBack(active, reservation, { operationId, reason }, context);
    await advance(active, reservation, state, { operationId, reason, stamp: "releasedAt" }, context);
    return { reservation, replayed: false };
  });
}

export const releaseReservation = (id, { operationId, reason }, context, session) => end(id, "RELEASED", { operationId, reason }, context, session);

export function expireReservation(id, context = { service: "expiry-sweep" }, session) {
  const onlyIf = ({ state, expiresAt }) => state === "HELD" && expiresAt <= new Date();
  return end(id, "EXPIRED", { operationId: `expire:${id}`, reason: "The hold was not used in time.", onlyIf }, context, session);
}

/** Ends a hold whose stock may no longer be used. Holds that belong to an order stay, and need a person. */
export function invalidateReservation(id, { operationId = `invalidate:${id}`, reason }, context, session) {
  return end(id, "INVALIDATED", { operationId, reason, onlyIf: ({ state }) => state === "HELD" }, context, session);
}

/**
 * Replaces the blocked batches of a committed reservation with other usable stock, all or nothing.
 * This never happens on its own: an administrator starts it after looking at the reservation.
 */
export function reallocateReservation(id, { operationId }, context, session) {
  return run(session, ingredientsOf, async (active) => {
    const reservation = await load(id, active);
    if (recorded(reservation, "COMMITTED", operationId)) return { reservation, replayed: true };
    if (reservation.state !== "COMMITTED") throw closed("Only a reservation that belongs to an open order can get other stock.");
    const now = new Date(), until = latest(now, reservation.neededUntil);
    const blocked = await blockedAllocations(reservation, active, until);
    if (!blocked.length) throw new AppError(409, "RESERVATION_NOT_BLOCKED", "All batches of this reservation can still be used.");
    const names = new Set(blocked.map(({ batch }) => String(batch._id)));
    const parts = reservation.toObject().allocations;
    const kept = parts.filter(({ batch }) => !names.has(String(batch))), replaced = parts.filter(({ batch }) => names.has(String(batch)));
    const units = new Map(reservation.requirements.map(({ ingredient, unit }) => [String(ingredient), unit]));
    const missing = new Map();
    for (const { ingredient, quantityMilli } of replaced) missing.set(String(ingredient), (missing.get(String(ingredient)) ?? 0) + quantityMilli);
    const reason = `Replaced ${blocked.map(({ batch }) => batch.reference).join(", ")}.`.slice(0, 300);

    await giveBack(active, { _id: reservation._id, allocations: replaced }, { operationId, reason }, context);
    const { batches, nonExpiring } = await loadUsable([...missing.keys()], until, active);
    const { allocations, shortages } = planAllocations([...missing].map(([ingredient, quantityMilli]) => ({ ingredient, unit: units.get(ingredient), quantityMilli })), batches, { nonExpiring, until });
    if (shortages.length) throw new AppError(409, "STOCK_UNAVAILABLE", "There is not enough other stock. Receive more, or cancel the order.");
    await setAside(active, reservation, allocations, { until, nonExpiring, operationId, reason }, context);

    const merged = new Map(kept.map((part) => [String(part.batch), part]));
    for (const part of allocations) {
      const same = merged.get(String(part.batch));
      merged.set(String(part.batch), same ? { ...same, quantityMilli: same.quantityMilli + part.quantityMilli } : part);
    }
    reservation.allocations = [...merged.values()];
    reservation.history.push({ state: "COMMITTED", at: now, operationId, actor: context.actor, service: context.service, reason });
    await reservation.save({ session: active });
    await recordAudit(active, { ...context, operationId }, { resourceType: "RESERVATION", action: "REALLOCATED", resource: reservation._id, label: reservation.operationId, fields: ["allocations"] });
    return { reservation, replayed: false };
  });
}

/** For a caller with its own transaction, which reports the change after the commit. */
export async function ingredientsOfReservation(id) {
  const reservation = await InventoryReservation.findById(id).select("requirements.ingredient").lean();
  return reservation?.requirements.map(({ ingredient }) => ingredient) ?? [];
}
