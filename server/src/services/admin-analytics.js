import { Types } from "mongoose";
import {
  AccountClosureRequest, CashHandover, CodCollection, DeliveryAssignment, DeliveryZone, Ingredient, InventoryReservation,
  MealKit, Order, Payment, PaymentJob, Refund, StockBatch, Subscription, SubscriptionCycle, User,
} from "../models/index.js";
import { roles } from "../models/user.js";
import { AppError } from "../utils/app-error.js";
import { dayAfter, dayEnd, dayOf, dayStart, timeZone } from "../utils/india-time.js";
import { openRefundStatuses, uncollected } from "../utils/payment-fields.js";
import { inventorySummary } from "./stock-reads.js";
import { ingredientForecast, subscriptionSummary } from "./subscription-admin.js";

const ONE_DAY_MS = 86_400_000;

/* ---------- Pure helpers (exported for unit tests) ---------- */

/**
 * Resolves an IST calendar reporting window and its immediately preceding comparable period.
 * Returns exclusive UTC end bounds (`[startAt, endAt)`).
 */
export function resolvePeriod({ preset = "30d", from, to }, maxRangeDays = 366, now = new Date()) {
  const today = dayOf(now);
  let startDay = from;
  let endDay = to;
  if (preset === "today") {
    startDay = today;
    endDay = today;
  } else if (preset === "7d") {
    startDay = dayAfter(today, -6);
    endDay = today;
  } else if (preset === "30d") {
    startDay = dayAfter(today, -29);
    endDay = today;
  } else if (preset === "month") {
    startDay = `${today.slice(0, 7)}-01`;
    endDay = today;
  }
  if (!startDay || !endDay || startDay > endDay) {
    throw new AppError(422, "VALIDATION_ERROR", "Choose a valid date range.");
  }
  const startAt = dayStart(startDay);
  const endAt = dayEnd(endDay);
  const days = Math.round((endAt.getTime() - startAt.getTime()) / ONE_DAY_MS);
  if (days < 1 || days > maxRangeDays) {
    throw new AppError(422, "VALIDATION_ERROR", `Date range must be between 1 and ${maxRangeDays} days.`);
  }
  const prevEndDay = dayAfter(startDay, -1);
  const prevStartDay = dayAfter(startDay, -days);
  return {
    preset,
    timeZone,
    from: startDay,
    to: endDay,
    days,
    startAt,
    endAt,
    previous: {
      from: prevStartDay,
      to: prevEndDay,
      startAt: dayStart(prevStartDay),
      endAt: dayEnd(prevEndDay),
    },
  };
}

/** Percentage change rounded to 1 decimal place. Returns null when the comparison base is zero or missing. */
export function percentChange(current, previous) {
  if (current === null || current === undefined || previous === null || previous === undefined || previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/** Safe average ratio returning null when denominator is zero. */
export function safeRatio(numerator, denominator, precision = 1000) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * precision) / precision;
}

/**
 * Computes net collections and explicitly preserves negative periods when historical refunds exceed current collections.
 * Never treats cash handovers or pending authorizations as collections.
 */
export function computeCollectionTotals({ onlineCapturedMinor = 0, codCollectedMinor = 0, refundsProcessedMinor = 0 }) {
  const grossCollectionsMinor = onlineCapturedMinor + codCollectedMinor;
  return {
    onlineCapturedMinor,
    codCollectedMinor,
    grossCollectionsMinor,
    refundsProcessedMinor,
    netCollectionsMinor: grossCollectionsMinor - refundsProcessedMinor,
  };
}

export const metricDefinitions = Object.freeze({
  acceptedOrderValue: "Sum of immutable accepted order totals (integer paise) for orders with confirmedAt in the period. Excludes pending_payment drafts. Date basis: confirmedAt (Asia/Kolkata).",
  grossCollections: "Sum of distinct verified online Payment captures (capturedAt) plus actual CodCollection receipts (collectedAt). Excludes pending authorizations, extra-charge duplicates, and cash handovers.",
  processedRefunds: "Sum of verified processed Refunds (attempt excluded) by processedAt in the period. Historical-order refunds processed today are included here.",
  netCollections: "Gross collections minus processed refunds for the period. May be negative. Not accounting revenue or profit.",
  averageOrderValue: "Accepted order value divided by confirmed orders in the same cohort. Null when denominator is zero.",
  outstandingCod: "Current unpaid COD balance across non-cancelled orders (point-in-time, independent of selected date cohort).",
  unreconciledCash: "Sum of CodCollection receipts not yet included in a RECONCILED CashHandover.",
  profitability: "Unavailable: ingredient purchase costs, gateway fees, and operating expenses are not recorded completely enough to compute profit.",
  conversionFunnel: "Unavailable: first-party storefront visit and product-view instrumentation is not enabled.",
});

const dateFormatFor = (groupBy) => (groupBy === "month" ? "%Y-%m" : groupBy === "week" ? "%G-W%V" : "%Y-%m-%d");
const zoneFilter = (zoneId) => (zoneId ? { "delivery.zone": new Types.ObjectId(zoneId) } : {});

const sumField = async (Model, match, field) => {
  const [row] = await Model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, count: { $sum: 1 } } }]);
  return { totalMinor: row?.total ?? 0, count: row?.count ?? 0 };
};

async function periodCollections(startAt, endAt) {
  const [online, cod, refunds, pendingRefunds] = await Promise.all([
    sumField(Payment, { method: "online", capturedMinor: { $gt: 0 }, capturedAt: { $gte: startAt, $lt: endAt } }, "$capturedMinor"),
    sumField(CodCollection, { collectedAt: { $gte: startAt, $lt: endAt } }, "$amountMinor"),
    sumField(Refund, { status: "processed", attempt: { $exists: false }, processedAt: { $gte: startAt, $lt: endAt } }, "$amountMinor"),
    sumField(Refund, { status: { $in: openRefundStatuses }, createdAt: { $gte: startAt, $lt: endAt } }, "$amountMinor"),
  ]);
  const totals = computeCollectionTotals({
    onlineCapturedMinor: online.totalMinor,
    codCollectedMinor: cod.totalMinor,
    refundsProcessedMinor: refunds.totalMinor,
  });
  return {
    ...totals,
    onlineCount: online.count,
    codCount: cod.count,
    refundsProcessedCount: refunds.count,
    refundsPendingMinor: pendingRefunds.totalMinor,
    refundsPendingCount: pendingRefunds.count,
  };
}

async function outstandingCodAndCash() {
  const [owed, reconciledDocs, allCod] = await Promise.all([
    Payment.aggregate([
      { $match: { method: "cod", status: { $in: uncollected } } },
      { $lookup: { from: Order.collection.name, localField: "order", foreignField: "_id", as: "order" } },
      { $unwind: "$order" },
      { $match: { "order.status": { $ne: "cancelled" } } },
      { $group: { _id: null, total: { $sum: "$amountMinor" }, count: { $sum: 1 } } },
    ]),
    CashHandover.find({ status: "RECONCILED" }).select("collections").lean(),
    CodCollection.find().select("_id amountMinor").lean(),
  ]);
  const reconciledIds = new Set(reconciledDocs.flatMap((doc) => (doc.collections ?? []).map(String)));
  const unreconciled = allCod.filter((c) => !reconciledIds.has(String(c._id)));
  const discrepant = await sumField(CashHandover, { status: "DISCREPANT" }, "$discrepancyMinor");
  return {
    outstandingCodMinor: owed[0]?.total ?? 0,
    outstandingCodCount: owed[0]?.count ?? 0,
    unreconciledCashMinor: unreconciled.reduce((acc, row) => acc + row.amountMinor, 0),
    unreconciledCashCount: unreconciled.length,
    discrepantHandoversCount: discrepant.count,
    discrepantHandoversMinor: discrepant.totalMinor,
  };
}

async function confirmedOrderStats(startAt, endAt, zoneId) {
  const match = { confirmedAt: { $gte: startAt, $lt: endAt }, ...zoneFilter(zoneId) };
  const [row] = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        confirmedOrders: { $sum: 1 },
        acceptedValueMinor: { $sum: "$pricing.totalMinor" },
        cancelledAfterConfirm: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
        purchasers: { $addToSet: "$user" },
      },
    },
  ]);
  const confirmedOrders = row?.confirmedOrders ?? 0;
  const acceptedValueMinor = row?.acceptedValueMinor ?? 0;
  return {
    confirmedOrders,
    acceptedValueMinor,
    cancelledAfterConfirm: row?.cancelledAfterConfirm ?? 0,
    averageOrderValueMinor: confirmedOrders ? Math.round(acceptedValueMinor / confirmedOrders) : null,
    purchasingCustomers: row?.purchasers?.length ?? 0,
  };
}

/* ---------- Unified Executive Dashboard ---------- */

export async function getAdminDashboard(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const today = dayOf(now);

  const [
    currOrders, prevOrders, deliveredCount, activeOrders, awaitingDispatch,
    currCol, prevCol, cashState,
    activeSubscriptions, upcomingCycles, stock, exceptions,
  ] = await Promise.all([
    confirmedOrderStats(period.startAt, period.endAt, query.zoneId),
    confirmedOrderStats(period.previous.startAt, period.previous.endAt, query.zoneId),
    Order.countDocuments({ deliveredAt: { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) }),
    Order.countDocuments({ status: { $in: ["confirmed", "preparing", "packed", "out_for_delivery", "delivery_failed", "fulfillment_exception"] }, ...zoneFilter(query.zoneId) }),
    Order.countDocuments({ status: "packed", ...zoneFilter(query.zoneId) }),
    periodCollections(period.startAt, period.endAt),
    periodCollections(period.previous.startAt, period.previous.endAt),
    outstandingCodAndCash(),
    Subscription.countDocuments({ status: "ACTIVE" }),
    SubscriptionCycle.countDocuments({ date: { $gte: today }, status: { $in: ["UPCOMING", "SELECTION_REQUIRED", "LOCKED", "ORDER_CONFIRMED"] } }),
    inventorySummary(),
    getOperationsExceptions({ limit: 5 }, now),
  ]);

  return {
    generatedAt: now,
    currency: "INR",
    period: { preset: period.preset, from: period.from, to: period.to, days: period.days, timeZone: period.timeZone, previousFrom: period.previous.from, previousTo: period.previous.to },
    metrics: {
      confirmedOrders: { value: currOrders.confirmedOrders, previous: prevOrders.confirmedOrders, changePct: percentChange(currOrders.confirmedOrders, prevOrders.confirmedOrders), basis: "confirmedAt" },
      acceptedOrderValueMinor: { value: currOrders.acceptedValueMinor, previous: prevOrders.acceptedValueMinor, changePct: percentChange(currOrders.acceptedValueMinor, prevOrders.acceptedValueMinor), basis: "confirmedAt" },
      averageOrderValueMinor: { value: currOrders.averageOrderValueMinor, previous: prevOrders.averageOrderValueMinor, changePct: percentChange(currOrders.averageOrderValueMinor, prevOrders.averageOrderValueMinor), basis: "confirmedAt" },
      completedDeliveries: { value: deliveredCount, basis: "deliveredAt" },
      activeOrders: { value: activeOrders, basis: "current" },
      awaitingDispatch: { value: awaitingDispatch, basis: "current" },
      grossCollectionsMinor: { value: currCol.grossCollectionsMinor, previous: prevCol.grossCollectionsMinor, changePct: percentChange(currCol.grossCollectionsMinor, prevCol.grossCollectionsMinor), basis: "capturedAt/collectedAt" },
      processedRefundsMinor: { value: currCol.refundsProcessedMinor, previous: prevCol.refundsProcessedMinor, changePct: percentChange(currCol.refundsProcessedMinor, prevCol.refundsProcessedMinor), basis: "processedAt" },
      netCollectionsMinor: { value: currCol.netCollectionsMinor, previous: prevCol.netCollectionsMinor, changePct: percentChange(currCol.netCollectionsMinor, prevCol.netCollectionsMinor), basis: "net_period" },
      outstandingCodMinor: { value: cashState.outstandingCodMinor, count: cashState.outstandingCodCount, basis: "current" },
      unreconciledCashMinor: { value: cashState.unreconciledCashMinor, count: cashState.unreconciledCashCount, basis: "current" },
      activePurchasingCustomers: { value: currOrders.purchasingCustomers, previous: prevOrders.purchasingCustomers, changePct: percentChange(currOrders.purchasingCustomers, prevOrders.purchasingCustomers), basis: "confirmedAt" },
      activeSubscriptions: { value: activeSubscriptions, basis: "current" },
      upcomingSubscriptionCycles: { value: upcomingCycles, basis: "current" },
      lowStockIngredients: { value: stock.ingredients.low + stock.ingredients.out, basis: "current" },
      unresolvedExceptions: { value: exceptions.total, basis: "current" },
    },
    unavailable: {
      profitability: { value: null, status: "unavailable", reason: metricDefinitions.profitability },
      conversionFunnel: { value: null, status: "unavailable", reason: metricDefinitions.conversionFunnel },
    },
    definitions: metricDefinitions,
    exceptionsPreview: exceptions.items,
  };
}

/* ---------- Order Analytics ---------- */

export async function getOrdersAnalytics(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const match = { confirmedAt: { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) };
  const dateFmt = dateFormatFor(query.groupBy);

  const [series, byStatus, byZone, byMethod, bySource, topWindows, totals, cancellations, exceptions] = await Promise.all([
    Order.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: dateFmt, date: "$confirmedAt", timezone: timeZone } },
          orders: { $sum: 1 },
          acceptedValueMinor: { $sum: "$pricing.totalMinor" },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      { $match: { createdAt: { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Order.aggregate([
      { $match: match },
      { $group: { _id: { $ifNull: ["$delivery.zoneName", "Unassigned zone"] }, orders: { $sum: 1 }, acceptedValueMinor: { $sum: "$pricing.totalMinor" } } },
      { $sort: { orders: -1 } },
      { $limit: 20 },
    ]),
    Order.aggregate([
      { $match: match },
      { $group: { _id: { $ifNull: ["$paymentMethod", "unknown"] }, orders: { $sum: 1 }, acceptedValueMinor: { $sum: "$pricing.totalMinor" } } },
    ]),
    Order.aggregate([
      { $match: match },
      { $group: { _id: { $cond: [{ $ifNull: ["$subscription", false] }, "subscription", "one_time"] }, orders: { $sum: 1 }, acceptedValueMinor: { $sum: "$pricing.totalMinor" } } },
    ]),
    Order.aggregate([
      { $match: match },
      { $group: { _id: { $ifNull: ["$delivery.label", "Unspecified window"] }, orders: { $sum: 1 } } },
      { $sort: { orders: -1 } },
      { $limit: 10 },
    ]),
    confirmedOrderStats(period.startAt, period.endAt, query.zoneId),
    Order.countDocuments({ cancelledAt: { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) }),
    Order.countDocuments({ "exception.at": { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) }),
  ]);

  return {
    generatedAt: now,
    currency: "INR",
    dateBasis: "confirmedAt (Asia/Kolkata)",
    period: { from: period.from, to: period.to, groupBy: query.groupBy, timeZone },
    summary: { ...totals, cancelledInPeriod: cancellations, exceptionsInPeriod: exceptions },
    series: series.map((r) => ({ bucket: r._id, orders: r.orders, acceptedValueMinor: r.acceptedValueMinor })),
    byStatus: byStatus.map((r) => ({ status: r._id, count: r.count })),
    byZone: byZone.map((r) => ({ zone: r._id, orders: r.orders, acceptedValueMinor: r.acceptedValueMinor })),
    byPaymentMethod: byMethod.map((r) => ({ method: r._id, orders: r.orders, acceptedValueMinor: r.acceptedValueMinor })),
    byOrderKind: bySource.map((r) => ({ kind: r._id, orders: r.orders, acceptedValueMinor: r.acceptedValueMinor })),
    popularWindows: topWindows.map((r) => ({ label: r._id, orders: r.orders })),
  };
}

/* ---------- Financial Collections Analytics ---------- */

export async function getCollectionsAnalytics(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const dateFmt = dateFormatFor(query.groupBy);
  const [current, previous, cashState, onlineSeries, codSeries, refundSeries] = await Promise.all([
    periodCollections(period.startAt, period.endAt),
    periodCollections(period.previous.startAt, period.previous.endAt),
    outstandingCodAndCash(),
    Payment.aggregate([
      { $match: { method: "online", capturedMinor: { $gt: 0 }, capturedAt: { $gte: period.startAt, $lt: period.endAt } } },
      { $group: { _id: { $dateToString: { format: dateFmt, date: "$capturedAt", timezone: timeZone } }, minor: { $sum: "$capturedMinor" } } },
    ]),
    CodCollection.aggregate([
      { $match: { collectedAt: { $gte: period.startAt, $lt: period.endAt } } },
      { $group: { _id: { $dateToString: { format: dateFmt, date: "$collectedAt", timezone: timeZone } }, minor: { $sum: "$amountMinor" } } },
    ]),
    Refund.aggregate([
      { $match: { status: "processed", attempt: { $exists: false }, processedAt: { $gte: period.startAt, $lt: period.endAt } } },
      { $group: { _id: { $dateToString: { format: dateFmt, date: "$processedAt", timezone: timeZone } }, minor: { $sum: "$amountMinor" } } },
    ]),
  ]);

  const buckets = new Map();
  const touch = (key) => {
    if (!buckets.has(key)) buckets.set(key, { bucket: key, onlineMinor: 0, codMinor: 0, refundsMinor: 0 });
    return buckets.get(key);
  };
  for (const r of onlineSeries) touch(r._id).onlineMinor = r.minor;
  for (const r of codSeries) touch(r._id).codMinor = r.minor;
  for (const r of refundSeries) touch(r._id).refundsMinor = r.minor;
  const series = [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)).map((b) => ({
    ...b,
    grossMinor: b.onlineMinor + b.codMinor,
    netMinor: b.onlineMinor + b.codMinor - b.refundsMinor,
  }));

  return {
    generatedAt: now,
    currency: "INR",
    period: { from: period.from, to: period.to, groupBy: query.groupBy, timeZone },
    note: "Collections reflect verified online captures and recorded COD receipts, minus processed refunds. Cash handovers are custody transfers and never counted as collections. Net collections are not accounting revenue or profit.",
    summary: current,
    comparison: {
      grossChangePct: percentChange(current.grossCollectionsMinor, previous.grossCollectionsMinor),
      refundsChangePct: percentChange(current.refundsProcessedMinor, previous.refundsProcessedMinor),
      netChangePct: percentChange(current.netCollectionsMinor, previous.netCollectionsMinor),
    },
    cashCustody: cashState,
    series,
    profitability: { value: null, status: "unavailable", reason: metricDefinitions.profitability },
  };
}

/* ---------- Product Performance Analytics ---------- */

export async function getProductsAnalytics(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const match = { confirmedAt: { $gte: period.startAt, $lt: period.endAt }, status: { $ne: "cancelled" }, ...zoneFilter(query.zoneId) };

  const [products, addOns, boxes] = await Promise.all([
    Order.aggregate([
      { $match: match },
      { $unwind: "$items" },
      {
        $group: {
          _id: "$items.mealKit",
          name: { $last: "$items.name" },
          slug: { $last: "$items.slug" },
          orders: { $addToSet: "$_id" },
          kitsSold: { $sum: "$items.quantity" },
          servingsSold: { $sum: { $multiply: ["$items.servings", "$items.quantity"] } },
          allocatedValueMinor: { $sum: "$items.lineAmountMinor" },
        },
      },
      {
        $project: {
          mealKitId: "$_id",
          name: 1,
          slug: 1,
          orderCount: { $size: "$orders" },
          kitsSold: 1,
          servingsSold: 1,
          allocatedValueMinor: 1,
        },
      },
      { $sort: { allocatedValueMinor: -1 } },
      { $limit: 50 },
    ]),
    Order.aggregate([
      { $match: match },
      { $unwind: "$items" },
      { $unwind: "$items.addOns" },
      {
        $group: {
          _id: "$items.addOns.code",
          name: { $last: "$items.addOns.name" },
          unitsSold: { $sum: { $multiply: [{ $ifNull: ["$items.addOns.quantity", 1] }, "$items.quantity"] } },
          valueMinor: { $sum: { $multiply: ["$items.addOns.unitAmountMinor", { $ifNull: ["$items.addOns.quantity", 1] }, "$items.quantity"] } },
        },
      },
      { $sort: { valueMinor: -1 } },
      { $limit: 30 },
    ]),
    Order.aggregate([
      { $match: match },
      { $unwind: "$items" },
      { $match: { "items.box.plan": { $exists: true } } },
      {
        $group: {
          _id: { ref: "$items.box.ref", planName: "$items.box.planName" },
          valueMinor: { $sum: "$items.lineAmountMinor" },
        },
      },
      {
        $group: {
          _id: "$_id.planName",
          boxesOrdered: { $sum: 1 },
          valueMinor: { $sum: "$valueMinor" },
        },
      },
      { $sort: { boxesOrdered: -1 } },
      { $limit: 20 },
    ]),
  ]);

  // Resolve current categories cleanly without mutating historical item names or prices.
  const kitIds = products.map((p) => p.mealKitId).filter(Boolean);
  const currentKits = kitIds.length
    ? await MealKit.find({ _id: { $in: kitIds } }).select("categories").populate("categories", "name").lean()
    : [];
  const catByKit = new Map(currentKits.map((k) => [String(k._id), (k.categories ?? []).map((c) => c.name)]));
  const categoryMap = new Map();
  for (const p of products) {
    const cats = catByKit.get(String(p.mealKitId)) ?? ["Uncategorized"];
    for (const c of cats) {
      const entry = categoryMap.get(c) ?? { category: c, kitsSold: 0, servingsSold: 0, allocatedValueMinor: 0 };
      entry.kitsSold += p.kitsSold;
      entry.servingsSold += p.servingsSold;
      entry.allocatedValueMinor += p.allocatedValueMinor;
      categoryMap.set(c, entry);
    }
  }

  return {
    generatedAt: now,
    currency: "INR",
    dateBasis: "confirmedAt (non-cancelled orders, immutable item snapshots; meal box lines counted once)",
    period: { from: period.from, to: period.to, timeZone },
    products: products.map(({ _id, ...rest }) => ({ ...rest, mealKitId: String(_id) })),
    categories: [...categoryMap.values()].sort((a, b) => b.allocatedValueMinor - a.allocatedValueMinor),
    addOns: addOns.map((a) => ({ code: a._id, name: a.name, unitsSold: a.unitsSold, valueMinor: a.valueMinor })),
    boxPlans: boxes.map((b) => ({ planName: b._id, boxesOrdered: b.boxesOrdered, valueMinor: b.valueMinor })),
  };
}

/* ---------- Customer Analytics ---------- */

export async function getCustomersAnalytics(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const [newRegistrations, totalRegistered, periodOrders, activeSubscribers] = await Promise.all([
    User.countDocuments({ role: roles.customer, createdAt: { $gte: period.startAt, $lt: period.endAt } }),
    User.countDocuments({ role: roles.customer }),
    Order.aggregate([
      { $match: { confirmedAt: { $gte: period.startAt, $lt: period.endAt }, status: { $ne: "cancelled" } } },
      { $group: { _id: "$user", orders: { $sum: 1 }, observedSpendMinor: { $sum: "$pricing.totalMinor" } } },
    ]),
    Subscription.distinct("user", { status: "ACTIVE" }),
  ]);

  const purchaserIds = periodOrders.map((r) => r._id);
  const priorPurchasers = purchaserIds.length
    ? new Set((await Order.distinct("user", { user: { $in: purchaserIds }, confirmedAt: { $lt: period.startAt }, status: { $ne: "cancelled" } })).map(String))
    : new Set();

  let newPurchasers = 0;
  let returningPurchasers = 0;
  let repeatInPeriod = 0;
  let totalObservedSpendMinor = 0;
  for (const row of periodOrders) {
    totalObservedSpendMinor += row.observedSpendMinor;
    if (priorPurchasers.has(String(row._id))) returningPurchasers += 1;
    else newPurchasers += 1;
    if (row.orders >= 2) repeatInPeriod += 1;
  }

  const purchasingCount = periodOrders.length;
  return {
    generatedAt: now,
    currency: "INR",
    period: { from: period.from, to: period.to, timeZone },
    note: "Registered accounts are distinct from purchasing customers. Observed spend reflects historical confirmed orders in this window — not predicted lifetime value.",
    totalRegisteredCustomers: totalRegistered,
    newRegistrations,
    purchasingCustomers: purchasingCount,
    newPurchasingCustomers: newPurchasers,
    returningPurchasingCustomers: returningPurchasers,
    repeatInPeriodCustomers: repeatInPeriod,
    repeatPurchaseRatePct: safeRatio(repeatInPeriod * 100, purchasingCount, 10),
    activeSubscriptionCustomers: activeSubscribers.length,
    observedAverageSpendPerCustomerMinor: purchasingCount ? Math.round(totalObservedSpendMinor / purchasingCount) : null,
    conversionFunnel: { status: "unavailable", reason: metricDefinitions.conversionFunnel },
  };
}

/* ---------- Delivery & Fulfillment Analytics ---------- */

export async function getDeliveryAnalytics(query, config, now = new Date()) {
  const period = resolvePeriod(query, config.admin?.analyticsMaxRangeDays ?? 366, now);
  const [deliveredOrders, failedAssignments, totalAttempts, dispatchBacklog, byZone, agentWorkload, cashState] = await Promise.all([
    Order.find({ deliveredAt: { $gte: period.startAt, $lt: period.endAt }, ...zoneFilter(query.zoneId) })
      .select("confirmedAt issuedAt deliveredAt delivery.endsAt delivery.zoneName")
      .limit(5000)
      .lean(),
    DeliveryAssignment.aggregate([
      { $match: { status: "FAILED", failedAt: { $gte: period.startAt, $lt: period.endAt } } },
      { $group: { _id: null, attempts: { $sum: 1 }, uniqueOrders: { $addToSet: "$order" } } },
    ]),
    DeliveryAssignment.countDocuments({ assignedAt: { $gte: period.startAt, $lt: period.endAt } }),
    Order.countDocuments({ status: "packed", ...zoneFilter(query.zoneId) }),
    DeliveryAssignment.aggregate([
      { $match: { assignedAt: { $gte: period.startAt, $lt: period.endAt } } },
      { $group: { _id: "$zone", assignments: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } } } },
    ]),
    DeliveryAssignment.aggregate([
      { $match: { status: { $in: ["OFFERED", "ACCEPTED", "PICKED_UP"] } } },
      { $group: { _id: "$agent", activeAssignments: { $sum: 1 }, onRoad: { $sum: { $cond: [{ $eq: ["$status", "PICKED_UP"] }, 1, 0] } } } },
    ]),
    outstandingCodAndCash(),
  ]);

  let onTime = 0;
  let withWindow = 0;
  const prepMinutes = [];
  const deliveryMinutes = [];
  for (const order of deliveredOrders) {
    if (order.delivery?.endsAt) {
      withWindow += 1;
      if (order.deliveredAt <= order.delivery.endsAt) onTime += 1;
    }
    if (order.confirmedAt && order.issuedAt && order.issuedAt >= order.confirmedAt) {
      prepMinutes.push((order.issuedAt - order.confirmedAt) / 60_000);
    }
    if (order.issuedAt && order.deliveredAt && order.deliveredAt >= order.issuedAt) {
      deliveryMinutes.push((order.deliveredAt - order.issuedAt) / 60_000);
    }
  }
  const avg = (list) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null);
  const failedOrdersCount = failedAssignments[0]?.uniqueOrders?.length ?? 0;
  const failedAttemptsCount = failedAssignments[0]?.attempts ?? 0;
  const zoneIds = byZone.map((z) => z._id).filter(Boolean);
  const zoneMap = new Map((await DeliveryZone.find({ _id: { $in: zoneIds } }).select("name").lean()).map((z) => [String(z._id), z.name]));
  const agentIds = agentWorkload.map((a) => a._id).filter(Boolean);
  const agentMap = new Map((await User.find({ _id: { $in: agentIds } }).select("name").lean()).map((u) => [String(u._id), u.name]));

  const deliveredCount = deliveredOrders.length;
  return {
    generatedAt: now,
    period: { from: period.from, to: period.to, timeZone },
    note: "Completion and on-time figures come strictly from persisted timestamps. No ETA or GPS speeds are inferred.",
    deliveredOrders: deliveredCount,
    onTimeDeliveries: onTime,
    onTimeRatePct: safeRatio(onTime * 100, withWindow, 10),
    failedAttempts: failedAttemptsCount,
    failedUniqueOrders: failedOrdersCount,
    totalAssignments: totalAttempts,
    failedAttemptRatePct: safeRatio(failedAttemptsCount * 100, totalAttempts, 10),
    completionRatePct: safeRatio(deliveredCount * 100, deliveredCount + failedOrdersCount, 10),
    avgPrepMinutes: avg(prepMinutes),
    avgPostIssueToDeliveryMinutes: avg(deliveryMinutes),
    dispatchBacklog,
    byZone: byZone.map((z) => ({ zone: z._id ? zoneMap.get(String(z._id)) ?? "Removed zone" : "Unassigned", assignments: z.assignments, completed: z.completed })),
    activeAgentWorkload: agentWorkload.map((a) => ({ agentId: String(a._id), name: agentMap.get(String(a._id)) ?? "Agent", activeAssignments: a.activeAssignments, onRoad: a.onRoad })),
    cashCustody: cashState,
  };
}

/* ---------- Inventory & Subscriptions Analytics Reuses ---------- */

export async function getInventoryAnalytics({ from, to, zoneId }, now = new Date()) {
  const defaultFrom = from ?? dayOf(now);
  const defaultTo = to ?? dayAfter(defaultFrom, 13);
  const [summary, forecast] = await Promise.all([
    inventorySummary(),
    ingredientForecast({ from: defaultFrom, to: defaultTo, zoneId }),
  ]);
  return { generatedAt: now, summary, forecast };
}

export async function getSubscriptionsAnalytics(now = new Date()) {
  return subscriptionSummary(now);
}

/* ---------- Unified Operations Exception Queue ---------- */

export async function getOperationsExceptions({ type, priority, limit = 50 }, now = new Date()) {
  const soon = new Date(+now + 7 * ONE_DAY_MS);
  const today = dayOf(now);

  const [
    expiringBatches,
    blockedReservations,
    paymentExceptions,
    pendingRefunds,
    exhaustedJobs,
    orderExceptions,
    subReconcile,
    missedSelections,
    failedDeliveries,
    discrepantCash,
    closureRequests,
  ] = await Promise.all([
    StockBatch.find({ status: "ACTIVE", onHandMilli: { $gt: 0 }, expiresAt: { $lte: soon } }).select("reference ingredient expiresOn expiresAt").limit(20).lean(),
    InventoryReservation.find({ needsAttention: true, state: { $in: ["HELD", "COMMITTED"] } }).select("orderNumber state updatedAt").limit(20).lean(),
    Payment.find({ "exception.at": { $exists: true } }).select("order exception status").limit(20).lean(),
    Refund.find({ status: "reconciliation_required" }).select("reference payment amountMinor updatedAt").limit(20).lean(),
    PaymentJob.find({ status: "exhausted" }).select("key kind lastError updatedAt").limit(20).lean(),
    Order.find({ status: "fulfillment_exception" }).select("orderNumber exception updatedAt").limit(20).lean(),
    Subscription.find({ status: "RECONCILIATION_REQUIRED" }).select("reference notice updatedAt").limit(20).lean(),
    SubscriptionCycle.find({ status: "SELECTION_REQUIRED", date: { $gte: today }, deadline: { $lte: now } }).select("subscription date deadline").limit(20).lean(),
    DeliveryAssignment.find({ status: "FAILED" }).sort({ failedAt: -1 }).select("assignmentRef orderNumber failureReason failedAt").limit(20).lean(),
    CashHandover.find({ status: "DISCREPANT" }).select("handoverRef discrepancyMinor recordedAt").limit(20).lean(),
    AccountClosureRequest.find({ status: { $in: ["BLOCKED", "READY_FOR_REVIEW"] } }).select("user status blockers createdAt").limit(20).lean(),
  ]);

  const ingIds = expiringBatches.map((b) => b.ingredient).filter(Boolean);
  const ingMap = ingIds.length
    ? new Map((await Ingredient.find({ _id: { $in: ingIds } }).select("name").lean()).map((i) => [String(i._id), i.name]))
    : new Map();
  const payOrderIds = paymentExceptions.map((p) => p.order).filter(Boolean);
  const payOrderMap = payOrderIds.length
    ? new Map((await Order.find({ _id: { $in: payOrderIds } }).select("orderNumber").lean()).map((o) => [String(o._id), o.orderNumber]))
    : new Map();

  const items = [
    ...blockedReservations.map((r) => ({
      type: "BLOCKED_RESERVATION", priority: "high", reference: r.orderNumber ?? String(r._id),
      summary: "Reserved inventory batch is blocked or expired.", at: r.updatedAt, href: `/admin/inventory/reservations/${r._id}`,
    })),
    ...orderExceptions.map((o) => ({
      type: "ORDER_EXCEPTION", priority: "high", reference: o.orderNumber,
      summary: o.exception?.message ?? "Order fulfillment exception requires review.", at: o.exception?.at ?? o.updatedAt, href: `/admin/orders/${o.orderNumber}`,
    })),
    ...paymentExceptions.map((p) => ({
      type: "PAYMENT_EXCEPTION", priority: "high", reference: payOrderMap.get(String(p.order)) ?? String(p._id),
      summary: p.exception?.message ?? `Payment exception (${p.exception?.code}).`, at: p.exception?.at, href: `/admin/payments/${p._id}`,
    })),
    ...pendingRefunds.map((r) => ({
      type: "REFUND_PENDING", priority: "high", reference: r.reference,
      summary: "Refund requires provider reconciliation.", at: r.updatedAt, href: `/admin/payments/${r.payment}`,
    })),
    ...exhaustedJobs.map((j) => ({
      type: "PAYMENT_JOB_EXHAUSTED", priority: "high", reference: j.key,
      summary: `Background ${j.kind} job exhausted retries.`, at: j.updatedAt, href: "/admin/payments",
    })),
    ...subReconcile.map((s) => ({
      type: "SUBSCRIPTION_RECONCILIATION", priority: "high", reference: s.reference,
      summary: s.notice?.message ?? "Subscription requires reconciliation.", at: s.updatedAt, href: "/admin/subscriptions",
    })),
    ...discrepantCash.map((c) => ({
      type: "CASH_DISCREPANCY", priority: "high", reference: c.handoverRef,
      summary: `Cash handover discrepancy of ₹${(Math.abs(c.discrepancyMinor) / 100).toFixed(2)}.`, at: c.recordedAt, href: "/admin/cash-handovers",
    })),
    ...failedDeliveries.map((d) => ({
      type: "FAILED_DELIVERY", priority: "medium", reference: d.orderNumber,
      summary: `Delivery attempt failed (${d.failureReason ?? "unspecified"}).`, at: d.failedAt, href: "/admin/dispatch",
    })),
    ...expiringBatches.map((b) => ({
      type: "EXPIRING_BATCH", priority: b.expiresAt <= now ? "high" : "medium", reference: b.reference,
      summary: `${ingMap.get(String(b.ingredient)) ?? "Ingredient"} batch expires ${b.expiresOn ?? "soon"}.`, at: b.expiresAt, href: `/admin/inventory/batches/${b._id}`,
    })),
    ...missedSelections.map((c) => ({
      type: "MISSED_SELECTION", priority: "low", reference: c.date,
      summary: `Subscription cycle deadline passed without meal selection.`, at: c.deadline, href: "/admin/subscriptions",
    })),
    ...closureRequests.map((c) => ({
      type: "CLOSURE_REQUEST", priority: "low", reference: String(c._id),
      summary: `Account closure request (${c.status}) awaiting review.`, at: c.createdAt, href: "/admin/users?hasClosureRequest=true",
    })),
  ];

  const rank = { high: 0, medium: 1, low: 2 };
  const filtered = items
    .filter((item) => (!type || item.type === type) && (!priority || item.priority === priority))
    .sort((a, b) => rank[a.priority] - rank[b.priority] || new Date(b.at ?? 0) - new Date(a.at ?? 0));

  return {
    generatedAt: now,
    total: filtered.length,
    countsByPriority: {
      high: items.filter((i) => i.priority === "high").length,
      medium: items.filter((i) => i.priority === "medium").length,
      low: items.filter((i) => i.priority === "low").length,
    },
    items: filtered.slice(0, limit),
  };
}
