import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  BoxPlanVersion, CheckoutSession, DeliveryZone, Ingredient, InventoryReservation, Order, Payment, StockBatch, Subscription, SubscriptionConsent,
  SubscriptionCycle, SubscriptionEvent, SubscriptionJob, User,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayAfter, dayEnd, dayOf, weekdayOf } from "../utils/india-time.js";
import { endedSubscriptions, subscriptionStatuses } from "../utils/subscription-fields.js";
import { escapePattern, pageMeta } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { measureBasket } from "./boxes.js";
import { menuVersion } from "./menus.js";
import { multiplyMinor, sumMinor } from "./pricing.js";
import { perMonth } from "./schedule.js";
import { nonExpiringAmong, readPool, usableFilter } from "./stock-allocation.js";
import { calculateIngredientRequirements } from "./stock-requirements.js";
import { cycleView } from "./subscriptions.js";
import { runSubscription } from "./subscription-jobs.js";

/*
 * What administrators see of subscriptions: the list, one agreement with its history, the ingredients the
 * coming deliveries need, and figures from stored records. Nothing here changes an agreement or a payment.
 */

/* ---------- List and detail ---------- */

async function needsAttention() {
  const [cycles, jobs] = await Promise.all([
    SubscriptionCycle.distinct("subscription", { status: "RECONCILIATION_REQUIRED" }),
    SubscriptionJob.distinct("subscription", { status: "exhausted" }),
  ]);
  return { $or: [{ status: "RECONCILIATION_REQUIRED" }, { "notice.code": { $exists: true } }, { _id: { $in: [...cycles, ...jobs] } }] };
}

const row = (subscription, people, plans, next) => {
  const person = people.get(String(subscription.user));
  return {
    id: String(subscription._id), reference: subscription.reference, status: subscription.status, billingMode: subscription.billingMode, frequency: subscription.frequency,
    planName: plans.get(`${subscription.plan}:${subscription.planVersion}`) ?? "Box plan", planVersion: subscription.planVersion, servings: subscription.servings,
    mealsPerBox: subscription.mealsPerBox, amountMinor: subscription.agreement.totalMinor,
    customer: { id: String(subscription.user), ...(person && { name: person.name, email: person.email }) },
    ...(next && { nextDelivery: { date: next.date, status: next.status } }),
    ...(subscription.notice && { notice: { code: subscription.notice.code, message: subscription.notice.message } }),
    ...(subscription.pending && { pending: subscription.pending.type }), createdAt: subscription.createdAt,
  };
};

async function related(rows) {
  const [users, versions, cycles] = await Promise.all([
    User.find({ _id: { $in: rows.map(({ user }) => user) } }).select("name email").lean(),
    BoxPlanVersion.find({ plan: { $in: rows.map(({ plan }) => plan) } }).select("plan version name").lean(),
    SubscriptionCycle.find({ subscription: { $in: rows.map(({ _id }) => _id) }, date: { $gte: dayOf(new Date()) }, status: { $nin: ["SKIPPED", "EXPIRED"] } })
      .select("subscription date status").sort({ date: 1 }).limit(2000).lean(),
  ]);
  return {
    people: new Map(users.map((user) => [String(user._id), user])),
    plans: new Map(versions.map((version) => [`${version.plan}:${version.version}`, version.name])),
    next: (id) => cycles.find((cycle) => String(cycle.subscription) === String(id)),
  };
}

export async function listAllSubscriptions({ status, billingMode, q, attention, page, limit }) {
  const filter = {
    ...(status && { status }), ...(billingMode && { billingMode }), ...(q && { reference: { $regex: escapePattern(q.toUpperCase()) } }),
    ...(attention && await needsAttention()),
  };
  const [rows, total] = await Promise.all([
    Subscription.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Subscription.countDocuments(filter),
  ]);
  const { people, plans, next } = await related(rows);
  return { data: rows.map((subscription) => row(subscription, people, plans, next(subscription._id))), meta: pageMeta(page, limit, total) };
}

export async function readAnySubscription(id) {
  const subscription = await Subscription.findById(id);
  if (!subscription) throw new AppError(404, "SUBSCRIPTION_NOT_FOUND", "This subscription was not found.");
  const [cycles, events, consents, job, { people, plans, next }] = await Promise.all([
    SubscriptionCycle.find({ subscription: id }).sort({ date: -1 }).limit(60),
    SubscriptionEvent.find({ subscription: id }).sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
    SubscriptionConsent.find({ subscription: id }).sort({ createdAt: -1 }).limit(20).lean(),
    SubscriptionJob.findOne({ subscription: id }).lean(),
    related([subscription]),
  ]);
  const orderIds = cycles.map(({ order }) => order).filter(Boolean);
  const [orders, payments] = await Promise.all([Order.find({ subscription: id }).select("orderNumber status").lean(), Payment.find({ order: { $in: orderIds } }).select("order status").lean()]);
  const byId = new Map(orders.map((order) => [String(order._id), { ...order, paymentStatus: payments.find((payment) => String(payment.order) === String(order._id))?.status }]));
  const record = subscription.provider;
  return {
    ...row(subscription, people, plans, next(subscription._id)),
    amounts: subscription.agreement.toObject(), startDate: subscription.startDate, deliveryTime: subscription.deliveryTime, version: subscription.__v ?? 0,
    // What a customer can do is not part of the view of an administrator.
    cycles: cycles.map((cycle) => Object.fromEntries(Object.entries(cycleView(cycle, subscription, byId)).filter(([name]) => name !== "can"))),
    history: events.map(({ type, source, createdAt, note }) => ({ type, source, at: createdAt, ...(note && { note }) })),
    consents: consents.map(({ kind, policyVersion, amountMinor, billingMode, createdAt, terms }) => ({ kind, policyVersion, amountMinor, billingMode, terms, at: createdAt })),
    // Every order of this subscription, also the cancelled ones that hold money to be returned.
    orders: orders.map(({ _id, orderNumber, status }) => ({ id: String(_id), orderNumber, status })),
    ...(job && { job: { status: job.status, attempts: job.attempts, nextRunAt: job.nextRunAt, ...(job.lastError && { lastError: job.lastError }) } }),
    ...(record && { gateway: {
      mode: record.account, ...(record.subscriptionId && { subscriptionId: record.subscriptionId }), ...(record.status && { status: record.status }),
      ...(record.chargeAt && { chargeAt: record.chargeAt }), ...(record.paidCount !== undefined && { paidCount: record.paidCount }), totalCount: record.totalCount,
      ...(record.lastError && { lastError: record.lastError }),
    } }),
  };
}

/** Asks the gateway again and runs the pending work now. It sends no payment and changes no agreement. */
export async function reconcileSubscription(id, context, config, provider) {
  const subscription = await Subscription.findById(id).select("reference").lean();
  if (!subscription) throw new AppError(404, "SUBSCRIPTION_NOT_FOUND", "This subscription was not found.");
  await commerceTransaction(async (session) => {
    await SubscriptionJob.updateOne({ subscription: id }, { $set: { status: "due", attempts: 0, nextRunAt: new Date() }, $setOnInsert: { subscription: id } }, { upsert: true, session });
    await recordAudit(session, context, { resourceType: "SUBSCRIPTION", action: "RECONCILED", resource: subscription._id, label: subscription.reference });
  });
  try {
    await runSubscription(id, { config, provider });
  } catch (error) {
    if (error.name !== "ProviderError") throw error;
    throw new AppError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "The payment service could not be reached. The job tries again on its own.");
  }
  return readAnySubscription(id);
}

/* ---------- Ingredient forecast ---------- */

const planned = ["UPCOMING", "SELECTION_REQUIRED", "LOCKED", "FAILED"];
const maxForecastDays = 62, maxForecastRecords = 3000;

const weekOf = (date) => dayAfter(date, -((["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].indexOf(weekdayOf(date)) + 7) % 7));

/** The needs of one planned delivery, or null when the records cannot say. */
async function needsOfCycle(cycle, subscription, meals) {
  const menu = cycle.menu ? await menuVersion(cycle.menu, cycle.menuVersion) : null;
  if (!menu) return null;
  const { lines } = await measureBasket({ boxes: [{ ref: String(cycle._id), plan: await BoxPlanVersion.findOne({ plan: subscription.plan, version: subscription.planVersion }).lean(), menu, servings: subscription.servings, meals, subscription: true }] });
  try {
    const { requirements } = await calculateIngredientRequirements(lines.map(({ productId, sku, quantity, addOns }) => ({ mealKit: productId, sku, quantity, addOns: addOns.map(({ code, quantity: count }) => ({ code, quantity: count })) })));
    return requirements;
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return null;
  }
}

/**
 * Expected demand for the delivery dates of a range. Confirmed orders and open checkouts have their food
 * set aside already. Planned deliveries do not, so only they are compared with the stock that is still free.
 * Nothing is bought, reserved, or changed.
 */
export async function ingredientForecast({ from, to, zoneId }) {
  if ((dayEnd(to) - dayEnd(from)) / 86_400_000 >= maxForecastDays) throw new AppError(422, "VALIDATION_ERROR", `Choose at most ${maxForecastDays} days.`, [{ field: "query.to", message: `Choose at most ${maxForecastDays} days.` }]);
  const demand = new Map();
  const add = (requirements, column, date, zone) => {
    for (const { ingredient, unit, quantityMilli } of requirements) {
      const id = String(ingredient);
      const entry = demand.get(id) ?? { unit, committedMilli: 0, reservedMilli: 0, plannedMilli: 0, byDate: new Map() };
      entry[column] += quantityMilli;
      const key = `${date}|${zone}`;
      entry.byDate.set(key, (entry.byDate.get(key) ?? 0) + quantityMilli);
      demand.set(id, entry);
    }
  };
  const inZone = zoneId ? { "delivery.zone": zoneId } : {};

  // Orders that are confirmed and not yet issued from stock.
  const orders = await Order.find({ "delivery.date": { $gte: from, $lte: to }, stockState: "reserved", status: { $ne: "cancelled" }, ...inZone }).select("reservation delivery").limit(maxForecastRecords).lean();
  // Checkouts that hold food at this moment.
  const open = await CheckoutSession.find({ status: "HELD", expiresAt: { $gt: new Date() }, "delivery.date": { $gte: from, $lte: to }, ...(zoneId && { zone: zoneId }) }).select("inventoryReservation delivery zone").limit(maxForecastRecords).lean();
  const reservations = new Map((await InventoryReservation.find({ _id: { $in: [...orders.map(({ reservation }) => reservation), ...open.map(({ inventoryReservation }) => inventoryReservation)].filter(Boolean) } }).select("requirements").lean())
    .map((reservation) => [String(reservation._id), reservation.requirements]));
  for (const order of orders) add(reservations.get(String(order.reservation)) ?? [], "committedMilli", order.delivery.date, String(order.delivery.zone ?? ""));
  for (const checkout of open) add(reservations.get(String(checkout.inventoryReservation)) ?? [], "reservedMilli", checkout.delivery.date, String(checkout.zone));

  // Deliveries of subscriptions that are not held and not ordered yet. Skipped and cancelled ones are not among them.
  const cycles = await SubscriptionCycle.find({ date: { $gte: from, $lte: to }, status: { $in: planned }, checkoutSession: { $exists: false } }).limit(maxForecastRecords).lean();
  const subscriptions = new Map((await Subscription.find({ _id: { $in: cycles.map(({ subscription }) => subscription) }, status: { $in: ["ACTIVE", "PAUSE_REQUESTED", "PAST_DUE"] }, ...(zoneId && { zone: zoneId }) }).lean())
    .map((subscription) => [String(subscription._id), subscription]));
  const counts = { selected: 0, estimatedFromDefaults: 0, incompleteSelection: 0, notCalculable: 0 };
  for (const cycle of cycles) {
    const subscription = subscriptions.get(String(cycle.subscription));
    if (!subscription) continue;
    const chosen = cycle.meals.length ? cycle.meals : subscription.useDefaults && cycle.reason !== "SELECTION_MISSED" ? subscription.meals : [];
    if (!chosen.length) { counts.incompleteSelection += 1; continue; }
    const requirements = await needsOfCycle(cycle, subscription, chosen);
    if (!requirements) { counts.notCalculable += 1; continue; }
    counts[cycle.meals.length ? "selected" : "estimatedFromDefaults"] += 1;
    add(requirements, "plannedMilli", cycle.date, String(subscription.zone));
  }

  const ids = [...demand.keys()];
  const until = dayEnd(to);
  const [ingredients, free, nonExpiring, zones] = await Promise.all([
    Ingredient.find({ _id: { $in: ids } }).select("name baseUnit displayUnit").lean(),
    ids.length ? readPool(ids, until) : new Map(),
    nonExpiringAmong(ids),
    DeliveryZone.find().select("name").lean(),
  ]);
  const onHand = new Map((ids.length ? await StockBatch.aggregate([
    { $match: { ingredient: { $in: ingredients.map(({ _id }) => _id) }, onHandMilli: { $gt: 0 }, ...usableFilter(until, nonExpiring) } },
    { $group: { _id: "$ingredient", total: { $sum: "$onHandMilli" } } },
  ]) : []).map(({ _id, total }) => [String(_id), total]));
  const zoneNames = new Map(zones.map((zone) => [String(zone._id), zone.name]));
  const names = new Map(ingredients.map((ingredient) => [String(ingredient._id), ingredient]));

  const rows = ids.map((id) => {
    const { unit, committedMilli, reservedMilli, plannedMilli, byDate } = demand.get(id);
    const availableMilli = free.get(id) ?? 0;
    return {
      ingredientId: id, name: names.get(id)?.name ?? "Unknown ingredient", unit,
      expectedMilli: committedMilli + reservedMilli + plannedMilli, committedMilli, reservedMilli, plannedMilli,
      onHandMilli: onHand.get(id) ?? 0, availableMilli, shortfallMilli: Math.max(0, plannedMilli - availableMilli),
      breakdown: [...byDate].map(([key, milli]) => {
        const [date, zone] = key.split("|");
        return { date, week: weekOf(date), ...(zone && { zoneId: zone, zoneName: zoneNames.get(zone) }), milli };
      }).sort((a, b) => a.date < b.date ? -1 : 1),
    };
  }).sort((a, b) => b.shortfallMilli - a.shortfallMilli || a.name.localeCompare(b.name));

  return {
    from, to, ...(zoneId && { zoneId }), generatedAt: new Date(), cycles: counts, ingredients: rows,
    truncated: [orders, open, cycles].some((list) => list.length >= maxForecastRecords),
  };
}

/* ---------- Figures ---------- */

const share = (part, whole) => whole ? Math.round((part / whole) * 10_000) / 10_000 : null;
const tally = async (match, field) => new Map((await Subscription.aggregate([{ $match: match }, { $group: { _id: `$${field}`, count: { $sum: 1 } } }])).map(({ _id, count }) => [_id, count]));

/** Figures from stored records only. A figure without data is null, never zero dressed up as a rate. */
export async function subscriptionSummary(now = new Date()) {
  const running = { status: { $nin: endedSubscriptions } };
  const today = dayOf(now), monthAgo = new Date(+now - 30 * 86_400_000);
  const [statuses, frequencies, modes, total, confirmed, awaiting, failed, payments, started, cancelled, older, kept, active] = await Promise.all([
    tally({}, "status"), tally(running, "frequency"), tally(running, "billingMode"), Subscription.countDocuments(),
    SubscriptionCycle.aggregate([
      { $match: { status: "ORDER_CONFIRMED", date: { $gte: today } } },
      { $lookup: { from: Order.collection.name, localField: "order", foreignField: "_id", as: "order" } },
      { $match: { "order.status": { $nin: ["cancelled", "delivered"] } } }, { $count: "count" },
    ]),
    SubscriptionCycle.countDocuments({ status: "SELECTION_REQUIRED", date: { $gte: today }, deadline: { $gt: now } }),
    SubscriptionCycle.countDocuments({ status: "FAILED" }),
    Payment.aggregate([
      { $match: { capturedMinor: { $gt: 0 } } },
      { $lookup: { from: Order.collection.name, localField: "order", foreignField: "_id", as: "order" } }, { $unwind: "$order" },
      { $match: { "order.subscription": { $exists: true } } },
      { $group: { _id: null, count: { $sum: 1 }, captured: { $sum: "$capturedMinor" }, refunded: { $sum: "$refundedMinor" }, due: { $sum: "$refundDueMinor" } } },
    ]),
    Subscription.countDocuments({ activatedAt: { $exists: true } }),
    Subscription.countDocuments({ activatedAt: { $exists: true }, status: "CANCELLED" }),
    Subscription.countDocuments({ activatedAt: { $lte: monthAgo } }),
    Subscription.countDocuments({ activatedAt: { $lte: monthAgo }, ...running }),
    Subscription.find({ status: "ACTIVE" }).select("frequency agreement.totalMinor").limit(10_000).lean(),
  ]);
  const byFrequency = Object.entries(perMonth).map(([frequency, [boxes, months]]) => Math.round(multiplyMinor(sumMinor(active.filter((entry) => entry.frequency === frequency).map((entry) => entry.agreement.totalMinor)), boxes) / months));
  const [money = { count: 0, captured: 0, refunded: 0, due: 0 }] = payments;
  return {
    generatedAt: now, total,
    byStatus: Object.fromEntries(subscriptionStatuses.map((status) => [status, statuses.get(status) ?? 0])),
    byFrequency: { WEEKLY: frequencies.get("WEEKLY") ?? 0, FORTNIGHTLY: frequencies.get("FORTNIGHTLY") ?? 0, MONTHLY: frequencies.get("MONTHLY") ?? 0 },
    byBillingMode: { MANUAL_RENEWAL: modes.get("MANUAL_RENEWAL") ?? 0, AUTO_RENEWAL: modes.get("AUTO_RENEWAL") ?? 0 },
    upcomingConfirmedDeliveries: confirmed[0]?.count ?? 0, awaitingSelection: awaiting, failedDeliveries: failed,
    payments: { successful: money.count, collectedMinor: money.captured - money.refunded, refundDueMinor: money.due },
    // Of those who started at least 30 days ago, the share still subscribed.
    retentionRate: share(kept, older), cancellationRate: share(cancelled, started),
    // What active agreements would bring in an average month if every box were paid. It is not collected money.
    estimatedMonthlyMinor: active.length ? sumMinor(byFrequency) : null,
  };
}
