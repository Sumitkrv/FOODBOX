import { Types } from "mongoose";
import { Ingredient, InventoryAlert, InventoryReservation, Order, StockBatch, StockMovement, Supplier, User } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { addDays, dayEnd, dayStart } from "../utils/india-time.js";
import { holdingStates } from "../utils/stock-fields.js";
import { fromMilli } from "../utils/units.js";
import { nameFilter, pageMeta } from "./admin-records.js";
import { expiringBatches } from "./stock-alerts.js";
import { blockOf, nonExpiringAmong, usableFilter } from "./stock-allocation.js";
import { costShareExpression, shareOfCost } from "./stock-valuation.js";

/* Everything the inventory pages show. Quantities leave here in grams, millilitres, or pieces. */

const objectId = (id) => new Types.ObjectId(String(id));
const isWhole = Number.isInteger;
const optional = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null && value !== ""));
const pageOf = ({ page, limit }) => ({ skip: (page - 1) * limit, limit });

/** Loads the names behind a list of records with one query per collection. */
async function namesFor({ ingredients = [], suppliers = [], batches = [], people = [], orders = [] }) {
  const read = async (Model, ids, fields) => {
    const unique = [...new Set(ids.filter(Boolean).map(String))];
    const rows = unique.length ? await Model.find({ _id: { $in: unique } }).select(fields).lean() : [];
    return new Map(rows.map((row) => [String(row._id), row]));
  };
  const [ingredient, supplier, batch, person, order] = await Promise.all([
    read(Ingredient, ingredients, "name baseUnit expiryPolicy expiryWarningDays"), read(Supplier, suppliers, "name"), read(StockBatch, batches, "reference ingredient status expiresAt"),
    read(User, people, "name"), read(Order, orders, "orderNumber status"),
  ]);
  const get = (map) => (id) => id ? map.get(String(id)) : undefined;
  return { ingredient: get(ingredient), supplier: get(supplier), batch: get(batch), person: get(person), order: get(order) };
}
const named = (record, id) => ({ id: String(id), name: record?.name ?? "Missing record" });

/* ---------- Ingredient stock ---------- */

const sumWhen = (condition, value) => ({ $sum: { $cond: [condition, value, 0] } });

/** Physical, reserved, and free stock per ingredient, added up from its batches by the database. */
function stockStages(now) {
  const usable = { $and: [
    { $eq: ["$status", "AVAILABLE"] },
    { $cond: [{ $ifNull: ["$expiresAt", false] }, { $gt: ["$expiresAt", now] }, { $eq: ["$$policy", "non-expiring"] }] },
  ] };
  return [
    { $lookup: {
      from: StockBatch.collection.name, let: { ingredient: "$_id", policy: "$expiryPolicy" }, as: "stock",
      pipeline: [
        { $match: { $expr: { $eq: ["$ingredient", "$$ingredient"] }, onHandMilli: { $gt: 0 } } },
        { $group: { _id: null, onHand: { $sum: "$onHandMilli" }, reserved: { $sum: "$reservedMilli" }, batches: { $sum: 1 }, free: sumWhen(usable, { $subtract: ["$onHandMilli", "$reservedMilli"] }) } },
      ],
    } },
    { $set: { stock: { $ifNull: [{ $first: "$stock" }, { onHand: 0, reserved: 0, free: 0, batches: 0 }] } } },
    { $set: { level: { $switch: {
      branches: [
        { case: { $lte: ["$stock.free", 0] }, then: "OUT" },
        { case: { $and: [{ $isNumber: "$lowStockMilli" }, { $lte: ["$stock.free", "$lowStockMilli"] }] }, then: "LOW" },
        { case: { $and: [{ $isNumber: "$reorderMilli" }, { $lte: ["$stock.free", "$reorderMilli"] }] }, then: "REORDER" },
      ],
      default: "OK",
    } } } },
  ];
}

export async function listStock({ q, level, page, limit }) {
  const { skip } = pageOf({ page, limit });
  const [found] = await Ingredient.aggregate([
    { $match: { active: true, ...nameFilter(q) } }, ...stockStages(new Date()), ...(level ? [{ $match: { level } }] : []),
    { $facet: { rows: [{ $sort: { name: 1, slug: 1 } }, { $skip: skip }, { $limit: limit }], total: [{ $count: "count" }] } },
  ]);
  return {
    data: found.rows.map(({ _id, name, slug, baseUnit, displayUnit, stock, level: state, lowStockMilli, reorderMilli, expiryPolicy, expiryWarningDays }) => ({
      id: String(_id), name, slug, unit: baseUnit, displayUnit, onHand: fromMilli(stock.onHand), reserved: fromMilli(stock.reserved), available: fromMilli(stock.free), batches: stock.batches, level: state,
      lowStock: isWhole(lowStockMilli) ? fromMilli(lowStockMilli) : null, reorder: isWhole(reorderMilli) ? fromMilli(reorderMilli) : null,
      expiryPolicy: expiryPolicy ?? "tracked", expiryWarningDays: expiryWarningDays ?? null,
    })),
    meta: pageMeta(page, limit, found.total[0]?.count ?? 0),
  };
}

/* ---------- Batches ---------- */

function expiryState({ expiresAt }, ingredient, now) {
  if (!expiresAt) return ingredient?.expiryPolicy === "non-expiring" ? "NOT_EXPIRING" : "UNKNOWN";
  if (expiresAt <= now) return "EXPIRED";
  return ingredient?.expiryWarningDays && expiresAt <= addDays(now, ingredient.expiryWarningDays) ? "SOON" : "OK";
}

function batchData(batch, names, now = new Date()) {
  const ingredient = names.ingredient(batch.ingredient);
  const block = blockOf(batch, { nonExpiring: ingredient?.expiryPolicy === "non-expiring", until: now });
  const value = shareOfCost(batch.costMinor, batch.onHandMilli, batch.receivedMilli);
  return {
    id: String(batch._id), reference: batch.reference, ingredient: named(ingredient, batch.ingredient), supplier: batch.supplier ? named(names.supplier(batch.supplier), batch.supplier) : null,
    ...optional({ lotNumber: batch.lotNumber, receiptReference: batch.receiptReference, storageLocation: batch.storageLocation, note: batch.note, statusReason: batch.statusReason, statusChangedAt: batch.statusChangedAt, manufacturedOn: batch.manufacturedOn, expiresOn: batch.expiresOn, expiresAt: batch.expiresAt }),
    unit: batch.unit, received: fromMilli(batch.receivedMilli), onHand: fromMilli(batch.onHandMilli), reserved: fromMilli(batch.reservedMilli),
    available: block ? 0 : fromMilli(batch.onHandMilli - batch.reservedMilli), costMinor: batch.costMinor ?? null, valueMinor: value, receivedAt: batch.receivedAt,
    expiry: expiryState(batch, ingredient, now), status: batch.status, blockedBy: block, version: batch.__v ?? 0, createdAt: batch.createdAt, updatedAt: batch.updatedAt,
  };
}

/** "Soon" depends on the warning time of each ingredient, so ingredients with the same time share a condition. */
async function soonFilter(now) {
  const groups = await Ingredient.aggregate([{ $match: { expiryWarningDays: { $gte: 1 } } }, { $group: { _id: "$expiryWarningDays", ids: { $push: "$_id" } } }]);
  return groups.length ? { $or: groups.map(({ _id: days, ids }) => ({ ingredient: { $in: ids }, expiresAt: { $gt: now, $lte: addDays(now, days) } })) } : { _id: null };
}

const sortFields = {
  received: { receivedAt: -1, _id: -1 }, expiry: { undated: 1, expiresAt: 1, receivedAt: 1, _id: 1 }, quantity: { onHandMilli: -1, _id: -1 }, reference: { reference: 1 },
};

export async function listBatches({ q, ingredient, supplier, status, expiry, stock, sort, page, limit }) {
  const now = new Date(), { skip } = pageOf({ page, limit });
  const text = q && nameFilter(q).$or[0].name;
  const matching = text ? (await Ingredient.find({ name: text }).select("_id").lean()).map(({ _id }) => _id) : [];
  const conditions = [
    ingredient && { ingredient: objectId(ingredient) }, supplier && { supplier: objectId(supplier) }, status && { status },
    text && { $or: [{ reference: text }, { lotNumber: text }, { receiptReference: text }, { ingredient: { $in: matching } }] },
    stock === "in" && { onHandMilli: { $gt: 0 } }, stock === "empty" && { onHandMilli: 0 },
    expiry === "expired" && { expiresAt: { $lte: now } }, expiry === "soon" && await soonFilter(now),
    expiry === "none" && { expiresAt: null }, expiry === "ok" && { expiresAt: { $gt: now } },
  ].filter(Boolean);
  const match = conditions.length ? { $and: conditions } : {};
  const [rows, total] = await Promise.all([
    StockBatch.aggregate([
      { $match: match }, ...(sort === "expiry" ? [{ $set: { undated: { $cond: [{ $ifNull: ["$expiresAt", false] }, 0, 1] } } }] : []),
      { $sort: sortFields[sort] }, { $skip: skip }, { $limit: limit },
    ]),
    StockBatch.countDocuments(match),
  ]);
  const names = await namesFor({ ingredients: rows.map((row) => row.ingredient), suppliers: rows.map((row) => row.supplier) });
  return { data: rows.map((row) => batchData(row, names, now)), meta: pageMeta(page, limit, total) };
}

export async function getBatch(id) {
  const batch = await StockBatch.findById(id).lean();
  if (!batch) throw new AppError(404, "NOT_FOUND", "This batch was not found.");
  const [names, holding, counts] = await Promise.all([
    namesFor({ ingredients: [batch.ingredient], suppliers: [batch.supplier], people: [batch.createdBy, batch.updatedBy] }),
    InventoryReservation.find({ "allocations.batch": batch._id, state: { $in: holdingStates } }).sort({ createdAt: -1 }).limit(50).lean(),
    InventoryReservation.aggregate([{ $match: { "allocations.batch": batch._id } }, { $group: { _id: "$state", count: { $sum: 1 } } }]),
  ]);
  const orders = await namesFor({ orders: holding.map(({ order }) => order) });
  return {
    ...batchData(batch, names), createdBy: names.person(batch.createdBy)?.name ?? null, updatedBy: names.person(batch.updatedBy)?.name ?? null,
    // Newest 50. The counts below cover all of them.
    affected: holding.map(({ _id, state, order, allocations, createdAt, expiresAt }) => ({
      id: String(_id), state, ...optional({ orderNumber: orders.order(order)?.orderNumber }), createdAt, expiresAt,
      quantity: fromMilli(allocations.filter((part) => String(part.batch) === String(batch._id)).reduce((sum, part) => sum + part.quantityMilli, 0)),
    })),
    reservationCounts: Object.fromEntries(counts.map(({ _id, count }) => [_id, count])),
  };
}

/* ---------- Movements ---------- */

const between = (from, to) => from || to ? { createdAt: { ...(from && { $gte: dayStart(from) }), ...(to && { $lt: dayEnd(to) }) } } : {};

export async function listMovements({ ingredient, batch, reservation, type, actor, from, to, page, limit }) {
  const filter = { ...optional({ ingredient, batch, reservation, type, actor }), ...between(from, to) };
  const { skip } = pageOf({ page, limit });
  const [rows, total] = await Promise.all([StockMovement.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(), StockMovement.countDocuments(filter)]);
  const names = await namesFor({ ingredients: rows.map((row) => row.ingredient), batches: rows.map((row) => row.batch), people: rows.map((row) => row.actor) });
  return {
    data: rows.map((row) => ({
      id: String(row._id), type: row.type, ingredient: named(names.ingredient(row.ingredient), row.ingredient), batch: { id: String(row.batch), reference: names.batch(row.batch)?.reference ?? "Missing batch" },
      unit: row.unit, onHandChange: fromMilli(row.onHandDeltaMilli), reservedChange: fromMilli(row.reservedDeltaMilli),
      onHandBefore: fromMilli(row.onHandBeforeMilli), onHandAfter: fromMilli(row.onHandAfterMilli), reservedBefore: fromMilli(row.reservedBeforeMilli), reservedAfter: fromMilli(row.reservedAfterMilli),
      ...optional({ reservationId: row.reservation && String(row.reservation), reason: row.reason, wasteReason: row.wasteReason, wasteCostMinor: row.wasteCostMinor, service: row.service }),
      operationId: row.operationId, actor: row.actor ? named(names.person(row.actor), row.actor) : null, createdAt: row.createdAt,
    })),
    meta: pageMeta(page, limit, total),
  };
}

/** People who caused a movement, for the filter. */
export async function movementActors() {
  const ids = await StockMovement.distinct("actor");
  return (await User.find({ _id: { $in: ids }, role: "ADMIN" }).select("name").sort({ name: 1 }).limit(100).lean()).map(({ _id, name }) => ({ id: String(_id), name }));
}

/* ---------- Reservations ---------- */

/** Batches that still hold reserved stock but may not be used. */
async function blockedBatchIds(now) {
  const nonExpiring = await nonExpiringAmong(null);
  const batches = await StockBatch.find({ reservedMilli: { $gt: 0 }, $nor: [usableFilter(now, nonExpiring)] }).select("_id").lean();
  return batches.map(({ _id }) => _id);
}

/** Orders whose stock was quarantined, recalled, or has expired. Always worked out from the current batches. */
const attentionFilter = async (now) => ({ state: "COMMITTED", "allocations.batch": { $in: await blockedBatchIds(now) } });

async function reservationData(rows, now) {
  const names = await namesFor({
    ingredients: rows.flatMap(({ requirements }) => requirements.map(({ ingredient }) => ingredient)), batches: rows.flatMap(({ allocations }) => allocations.map(({ batch }) => batch)),
    people: rows.flatMap(({ owner, history }) => [owner, ...history.map(({ actor }) => actor)]), orders: rows.map(({ order }) => order),
  });
  return rows.map((row) => {
    const allocations = row.allocations.map(({ batch, ingredient, quantityMilli }) => {
      const record = names.batch(batch), about = names.ingredient(ingredient);
      return {
        batch: { id: String(batch), reference: record?.reference ?? "Missing batch" }, ingredient: named(about, ingredient), unit: about?.baseUnit ?? "g", quantity: fromMilli(quantityMilli),
        blockedBy: record && holdingStates.includes(row.state) ? blockOf(record, { nonExpiring: about?.expiryPolicy === "non-expiring", until: now }) : null,
      };
    });
    const order = names.order(row.order);
    return {
      id: String(row._id), state: row.state, service: row.service, ...optional({ owner: names.person(row.owner)?.name, orderNumber: order?.orderNumber, reason: row.reason, neededUntil: row.neededUntil, committedAt: row.committedAt, releasedAt: row.releasedAt, consumedAt: row.consumedAt }),
      lines: row.lines.map(({ slug, sku, servings, quantity, addOns, recipeRevision }) => ({ slug, sku, servings, quantity, addOns: addOns.map(({ code, quantity: count }) => ({ code, quantity: count })), recipeRevision })),
      requirements: row.requirements.map(({ ingredient, unit, quantityMilli }) => ({ ingredient: named(names.ingredient(ingredient), ingredient), unit, quantity: fromMilli(quantityMilli) })),
      allocations, overdue: row.state === "HELD" && row.expiresAt <= now, needsAttention: row.state === "COMMITTED" && allocations.some(({ blockedBy }) => blockedBy),
      history: row.history.map(({ state, at, actor, service, reason }) => ({ state, at, ...optional({ actor: names.person(actor)?.name, service, reason }) })), createdAt: row.createdAt, expiresAt: row.expiresAt,
    };
  });
}

export async function listReservations({ state, ingredient, batch, attention, from, to, page, limit }) {
  const now = new Date(), { skip } = pageOf({ page, limit });
  const conditions = [optional({ state, "requirements.ingredient": ingredient, "allocations.batch": batch }), between(from, to), ...(attention ? [await attentionFilter(now)] : [])].filter((part) => Object.keys(part).length);
  const filter = conditions.length ? { $and: conditions } : {};
  const [rows, total] = await Promise.all([InventoryReservation.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(), InventoryReservation.countDocuments(filter)]);
  return { data: await reservationData(rows, now), meta: pageMeta(page, limit, total) };
}

export async function getReservation(id) {
  const row = await InventoryReservation.findById(id).lean();
  if (!row) throw new AppError(404, "NOT_FOUND", "This reservation was not found.");
  return (await reservationData([row], new Date()))[0];
}

/* ---------- Alerts ---------- */

export async function listAlerts({ state, type, page, limit }) {
  const filter = { ...(state === "OPEN" ? { open: true } : { state }), ...(type && { type }) }, { skip } = pageOf({ page, limit });
  const [rows, total] = await Promise.all([InventoryAlert.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(), InventoryAlert.countDocuments(filter)]);
  const batches = await StockBatch.find({ _id: { $in: rows.map(({ batch }) => batch).filter(Boolean) } }).select("reference status onHandMilli reservedMilli expiresOn").lean();
  const byId = new Map(batches.map((batch) => [String(batch._id), batch]));
  const names = await namesFor({ ingredients: rows.map(({ ingredient }) => ingredient), people: rows.map(({ acknowledgedBy }) => acknowledgedBy) });
  return {
    data: rows.map((row) => {
      const batch = byId.get(String(row.batch)), ingredient = names.ingredient(row.ingredient);
      return {
        id: String(row._id), type: row.type, state: row.state, ingredient: named(ingredient, row.ingredient), unit: ingredient?.baseUnit ?? "g", quantity: fromMilli(row.quantityMilli),
        threshold: isWhole(row.thresholdMilli) ? fromMilli(row.thresholdMilli) : null,
        batch: batch ? { id: String(batch._id), reference: batch.reference, status: batch.status, onHand: fromMilli(batch.onHandMilli), reserved: fromMilli(batch.reservedMilli), ...optional({ expiresOn: batch.expiresOn }) } : null,
        createdAt: row.createdAt, checkedAt: row.checkedAt, ...optional({ acknowledgedAt: row.acknowledgedAt, acknowledgedBy: names.person(row.acknowledgedBy)?.name, resolvedAt: row.resolvedAt }),
      };
    }),
    meta: pageMeta(page, limit, total),
  };
}

/* ---------- Summary ---------- */

/** Cost of a part of every batch. `withoutCost` counts the batches that this amount leaves out. */
function valueGroup(part, now, condition = true) {
  const has = { $gt: [part, 0] }, known = { $isNumber: "$costMinor" };
  const counts = (extra) => ({ $sum: { $cond: [{ $and: [condition, has, extra] }, 1, 0] } });
  return { known: { $sum: { $cond: [{ $and: [condition, has, known] }, costShareExpression(part), 0] } }, withCost: counts(known), without: counts({ $not: [known] }) };
}

async function valuation(now) {
  const nonExpiring = await nonExpiringAmong(null);
  const usable = { $and: [{ $eq: ["$status", "AVAILABLE"] }, { $cond: [{ $ifNull: ["$expiresAt", false] }, { $gt: ["$expiresAt", now] }, { $in: ["$ingredient", nonExpiring] }] }] };
  const parts = { physical: valueGroup("$onHandMilli", now), usable: valueGroup("$onHandMilli", now, usable), reserved: valueGroup("$reservedMilli", now) };
  const [row] = await StockBatch.aggregate([
    { $match: { onHandMilli: { $gt: 0 } } },
    { $group: { _id: null, ...Object.fromEntries(Object.entries(parts).flatMap(([name, group]) => Object.entries(group).map(([key, value]) => [`${name}_${key}`, value]))) } },
  ]);
  return Object.fromEntries(Object.keys(parts).map((name) => {
    const withoutCost = row?.[`${name}_without`] ?? 0;
    return [name, { knownMinor: Number(row?.[`${name}_known`] ?? 0), batches: (row?.[`${name}_withCost`] ?? 0) + withoutCost, withoutCost, complete: withoutCost === 0 }];
  }));
}

export async function inventorySummary() {
  const now = new Date(), month = addDays(now, -30);
  const [levels, expiring, statuses, reservations, attention, waste, received, value, alerts] = await Promise.all([
    Ingredient.aggregate([{ $match: { active: true } }, ...stockStages(now), { $group: { _id: "$level", count: { $sum: 1 }, withoutThreshold: sumWhen({ $not: [{ $isNumber: "$lowStockMilli" }] }, 1), withoutWarning: sumWhen({ $and: [{ $ne: ["$expiryPolicy", "non-expiring"] }, { $not: [{ $isNumber: "$expiryWarningDays" }] }] }, 1) } }]),
    Ingredient.find({ active: true }).select("expiryWarningDays").lean().then((ingredients) => expiringBatches(ingredients, now)),
    StockBatch.aggregate([{ $match: { onHandMilli: { $gt: 0 } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    InventoryReservation.aggregate([{ $match: { state: { $in: holdingStates } } }, { $group: { _id: "$state", count: { $sum: 1 } } }]),
    attentionFilter(now).then((filter) => InventoryReservation.countDocuments(filter)),
    StockMovement.aggregate([{ $match: { type: "WASTE" } }, { $group: {
      _id: null, count: { $sum: 1 }, knownMinor: { $sum: "$wasteCostMinor" }, withoutCost: sumWhen({ $not: [{ $isNumber: "$wasteCostMinor" }] }, 1),
      recent: sumWhen({ $gte: ["$createdAt", month] }, 1), recentMinor: sumWhen({ $gte: ["$createdAt", month] }, { $ifNull: ["$wasteCostMinor", 0] }),
    } }]),
    StockBatch.aggregate([{ $group: { _id: "$unit", quantity: { $sum: "$receivedMilli" }, batches: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    valuation(now),
    InventoryAlert.countDocuments({ open: true }),
  ]);
  const countOf = (rows, id) => rows.find(({ _id }) => _id === id)?.count ?? 0;
  const total = (rows, field = "count") => rows.reduce((sum, row) => sum + row[field], 0);
  return {
    checkedAt: now,
    ingredients: { tracked: total(levels), low: countOf(levels, "LOW"), reorder: countOf(levels, "REORDER"), out: countOf(levels, "OUT"), withoutThreshold: total(levels, "withoutThreshold"), withoutExpiryWarning: total(levels, "withoutWarning") },
    batches: {
      active: total(statuses), nearExpiry: expiring.filter(({ type }) => type === "NEAR_EXPIRY").length, expired: expiring.filter(({ type }) => type === "EXPIRED").length,
      quarantined: countOf(statuses, "QUARANTINED"), recalled: countOf(statuses, "RECALLED"),
    },
    reservations: { held: countOf(reservations, "HELD"), committed: countOf(reservations, "COMMITTED"), needAttention: attention },
    openAlerts: alerts,
    waste: { records: waste[0]?.count ?? 0, knownMinor: waste[0]?.knownMinor ?? 0, withoutCost: waste[0]?.withoutCost ?? 0, last30Days: { records: waste[0]?.recent ?? 0, knownMinor: waste[0]?.recentMinor ?? 0 } },
    received: received.map(({ _id, quantity, batches }) => ({ unit: _id, quantity: fromMilli(Number(quantity)), batches })),
    value,
  };
}

