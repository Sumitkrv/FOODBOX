import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import {
  CheckoutSession, DeliverySlot, Order, Payment, Subscription, SubscriptionConsent, SubscriptionCycle, SubscriptionEvent, SubscriptionJob, SubscriptionOperation,
} from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayOf, timeOf, windowText } from "../utils/india-time.js";
import {
  autoPayments, chargeLeadDays, cycleReasons, endedSubscriptions, maxSubscriptions, openCycles, subscriptionTerms,
} from "../utils/subscription-fields.js";
import { addressSnapshot, ownedAddress } from "./addresses.js";
import { pageMeta } from "./admin-records.js";
import { planVersion } from "./box-plans.js";
import { boxDeliveryProblem, choiceContext, measureBasket, toMeals } from "./boxes.js";
import { pricingRevision, sessionView } from "./checkout.js";
import { endHeld } from "./checkout-holds.js";
import { basisPoints } from "./coupon-rules.js";
import { moveCycle, moveSubscription, recordSubscriptionEvent } from "./cycle-records.js";
import { requireDelivery, zoneFor } from "./delivery.js";
import { checkoutAmounts, closesAt, deliveryCharge } from "./delivery-rules.js";
import { menuVersion, visibleVersions } from "./menus.js";
import { chargeMoment, occurrencesBetween } from "./schedule.js";
import { ensureProviderSubscription, launchInfo, sendRequest, syncSubscription } from "./subscription-billing.js";
import {
  choiceProblems, closeCycles, delivering, fixedAmountProblems, menuOfDate, orderLine, paymentUnderWay, prepareCycleCheckout, refreshCycles, reviveCycles,
} from "./subscription-cycles.js";
import { fingerprintOf, requireSameRequest } from "./stock-ledger.js";

/*
 * What a customer can do with a subscription. Every change checks the owner, the state, the version that
 * the customer saw, and payments that are under way. Changes apply to deliveries that have no order yet.
 */

/* ---------- What is offered ---------- */

/** Which ways of paying can really be offered. Automatic payment needs everything that makes it safe. */
export function billingModesOffered(config, provider) {
  if (!config.subscriptions.enabled || !config.checkout.tax) return [];
  const automatic = config.subscriptions.autoBilling && provider?.canReceiveWebhooks && config.delivery.horizonDays >= chargeLeadDays + 2;
  return ["MANUAL_RENEWAL", ...(automatic ? ["AUTO_RENEWAL"] : [])];
}

export const subscriptionOptions = (config, provider) => ({
  enabled: billingModesOffered(config, provider).length > 0, billingModes: billingModesOffered(config, provider),
  terms: subscriptionTerms, chargeLeadDays,
});

const unavailable = () => new AppError(503, "SUBSCRIPTIONS_UNAVAILABLE", "Subscriptions are not open at the moment. You can still order a box once.");

/* ---------- Quote and enrollment ---------- */

const problem = (code, message) => ({ code, message });

/** Everything an enrollment consists of, from stored records. It reads only. */
async function enrollmentState(user, input, config, provider, { session = null, now = new Date() } = {}) {
  const modes = billingModesOffered(config, provider);
  if (!modes.length) throw unavailable();
  const { planId, menuId, servings, frequency, billingMode, addressId, slotId } = input;
  if (!modes.includes(billingMode)) throw new AppError(422, "BILLING_MODE_UNAVAILABLE", "This way of paying is not offered.");
  const automatic = billingMode === "AUTO_RENEWAL", tax = config.checkout.tax;
  const { plan, menu } = await choiceContext({ planId, menuId }, now, session);
  if (!plan.subscriptionEligible || !plan.frequencies.includes(frequency)) throw new AppError(422, "PLAN_NOT_SUBSCRIBABLE", "This box plan is not offered as a subscription this often.");
  if (automatic && !plan.autoRenewEligible) throw new AppError(422, "PLAN_NOT_SUBSCRIBABLE", "This box plan cannot be paid automatically.");

  const address = await ownedAddress(user, addressId, session);
  const { zone, slot } = await requireDelivery({ postalCode: address.postalCode, slotId }, config, { session, now });
  const meals = toMeals(input.meals), ref = input.ref ?? "quote";
  const { boxes: [result], lines } = await measureBasket({ boxes: [{ ref, plan, menu, servings, meals, subscription: true }] }, session, { until: slot.endsAt });

  const startDate = slot.date, firstChargeAt = automatic ? chargeMoment(startDate, chargeLeadDays) : undefined;
  const problems = [...result.issues];
  const reason = boxDeliveryProblem(result, { zone: zone._id, date: startDate });
  if (reason) problems.push(problem("BOX_NOT_DELIVERABLE", reason));
  if (automatic) {
    problems.push(...fixedAmountProblems(menu, meals));
    if (frequency === "MONTHLY" && (Number(startDate.slice(8)) < 4 || Number(startDate.slice(8)) > 28)) {
      problems.push(problem("START_DATE", "A monthly subscription with automatic payment starts between the 4th and the 28th of a month."));
    }
    if (+firstChargeAt < +now + 3_600_000) problems.push(problem("START_DATE", `The first delivery with automatic payment must be at least ${chargeLeadDays + 1} days away.`));
  }

  let agreement;
  if (result.price) {
    const subtotalMinor = result.price.totalMinor, charge = deliveryCharge(zone, slot, subtotalMinor);
    if (charge.missingMinor) problems.push(problem("MINIMUM_ORDER", "This box is below the smallest order for your area."));
    const deliveryMinor = plan.freeDelivery ? charge.surchargeMinor : charge.deliveryMinor;
    const amounts = checkoutAmounts({ subtotalMinor, deliveryMinor, tax });
    agreement = {
      currency: "INR", subtotalMinor, savingMinor: result.price.savingMinor, deliveryMinor, taxMinor: amounts.taxMinor,
      deliveryTaxMinor: tax.mode === "additional" ? basisPoints(deliveryMinor, tax.deliveryBps) : 0, totalMinor: amounts.totalMinor,
      taxMode: tax.mode, ...(Number.isInteger(amounts.includedTaxMinor) && { includedTaxMinor: amounts.includedTaxMinor }), taxRevision: pricingRevision(tax),
    };
  }
  const deliveryTime = timeOf(slot.startsAt), totalCount = automatic ? autoPayments[frequency] : undefined;
  const terms = [...(automatic ? subscriptionTerms.automatic : subscriptionTerms.manual), ...subscriptionTerms.cancellation];
  const revision = fingerprintOf([billingMode, frequency, servings, result.meals.map(({ productId, quantity, addOns, revision: content }) => [productId, quantity, addOns, content]),
    agreement ?? null, startDate, deliveryTime, plan.version, menu.version, String(address._id), addressSnapshot(address), subscriptionTerms.version, totalCount ?? null]);
  return {
    plan, menu, address, zone, slot, meals, lines, result, agreement, problems, revision, terms, startDate, deliveryTime, firstChargeAt, totalCount,
    deadline: new Date(Math.min(+menu.selectionDeadline, +closesAt(slot, zone))),
  };
}

const quoteView = (state, { servings, frequency, billingMode }) => ({
  planId: String(state.plan.plan), planVersion: state.plan.version, planName: state.plan.name, menuId: String(state.menu.menu), menuVersion: state.menu.version,
  servings, frequency, billingMode, meals: state.result.meals.map(({ revision, ...meal }) => meal),
  startDate: state.startDate, deliveryTime: state.deliveryTime, window: windowText(state.slot), selectionDeadline: state.deadline,
  nextDates: occurrencesBetween(state.startDate, frequency, state.startDate, "9999-12-31", 4).map(({ date }) => date),
  ...(state.agreement && { amounts: state.agreement }),
  // With manual renewal the box price holds, and delivery and tax are those of the day of payment.
  amountsAre: billingMode === "AUTO_RENEWAL" ? "fixed" : "estimate",
  ...(state.firstChargeAt && { automatic: { firstChargeAt: state.firstChargeAt, totalCount: state.totalCount, chargeLeadDays } }),
  policyVersion: subscriptionTerms.version, terms: state.terms, problems: state.problems, valid: !state.problems.length && Boolean(state.agreement), revision: state.revision,
});

export async function quoteSubscription(user, input, config, provider) {
  return quoteView(await enrollmentState(user, input, config, provider), input);
}

/** Runs a change once per key. A repeat of the same request returns what the first one did. */
async function once(session, { actor, key, kind, input }, work) {
  const fingerprint = fingerprintOf([kind, input]);
  const previous = await SubscriptionOperation.findOne({ actor, key }).session(session).lean();
  if (previous) {
    requireSameRequest(previous, fingerprint);
    return { subscription: previous.subscription, replayed: true };
  }
  const subscription = await work();
  await SubscriptionOperation.create([{ actor, key, kind, fingerprint, subscription }], { session });
  return { subscription, replayed: false };
}

/** Two requests with the same key arrived together. The second run finds what the first one saved. */
async function perform(operation, work) {
  const attempt = () => commerceTransaction((session) => once(session, operation, () => work(session)));
  return attempt().catch((error) => {
    if (error.code !== 11000) throw error;
    return attempt();
  });
}

const book = (session, subscription, at = new Date()) => SubscriptionJob.updateOne({ subscription },
  { $set: { status: "due", attempts: 0, nextRunAt: at }, $setOnInsert: { subscription } }, { upsert: true, session });

const consentOf = (subscription, state, { kind, requestId }) => ({
  subscription: subscription._id, user: subscription.user, kind, billingMode: subscription.billingMode, policyVersion: subscriptionTerms.version,
  plan: subscription.plan, planVersion: subscription.planVersion, amountMinor: state.agreement.totalMinor, frequency: subscription.frequency,
  startDate: state.startDate, firstChargeAt: state.firstChargeAt, totalCount: state.totalCount, terms: state.terms, requestId,
});

const acceptedMeals = (state) => state.meals.map((meal, index) => ({ ...meal, seenRevision: state.result.meals[index].revision, name: state.result.meals[index].name }));

/** The amounts, the plan, and the rules that the customer agreed to must be the ones that are on offer now. */
function requireAccepted(state, input) {
  if (state.problems.length || !state.agreement) {
    throw new AppError(422, "INVALID_BOX", state.problems[0]?.message ?? "This box is not possible.", state.problems.map(({ code, message }) => ({ field: "body.meals", code, message })));
  }
  if (state.revision !== input.revision || input.policyVersion !== subscriptionTerms.version) {
    const error = new AppError(409, "QUOTE_CHANGED", "Something changed since you reviewed the subscription. Check the current details and confirm them again.");
    error.current = quoteView(state, input);
    throw error;
  }
}

export async function enroll(user, input, context, config, provider) {
  const { subscription: id, replayed } = await perform({ actor: user, key: context.key, kind: "ENROLL", input }, async (session) => {
    if (await Subscription.countDocuments({ user, status: { $nin: endedSubscriptions } }).session(session) >= maxSubscriptions) {
      throw new AppError(422, "SUBSCRIPTION_LIMIT", `You can have up to ${maxSubscriptions} running subscriptions.`);
    }
    const subscriptionId = new Types.ObjectId();
    const state = await enrollmentState(user, input, config, provider, { session });
    requireAccepted(state, input);
    const automatic = input.billingMode === "AUTO_RENEWAL", now = new Date();
    const meals = acceptedMeals(state), items = state.lines.map((line) => ({ ...orderLine(line), box: { ...line.box, ref: String(subscriptionId) } }));
    const [subscription] = await Subscription.create([{
      _id: subscriptionId, user, billingMode: input.billingMode, status: automatic ? "AWAITING_AUTHORIZATION" : "ACTIVE",
      plan: state.plan.plan, planVersion: state.plan.version, frequency: input.frequency, servings: input.servings,
      mealsPerBox: meals.reduce((sum, { quantity }) => sum + quantity, 0), meals, useDefaults: Boolean(input.useDefaults), baselineItems: items,
      address: state.address._id, zone: state.zone._id, deliveryTime: state.deliveryTime, startDate: state.startDate, anchorDate: state.startDate,
      agreement: state.agreement, policyVersion: subscriptionTerms.version, consentedAt: now, ...(!automatic && { activatedAt: now }),
      ...(automatic && { provider: { name: provider.id, account: provider.mode, startAt: state.firstChargeAt, totalCount: state.totalCount } }),
    }], { session });
    await SubscriptionCycle.create([{
      subscription: subscription._id, user, number: 0, date: state.startDate, status: "UPCOMING", menu: state.menu.menu, menuVersion: state.menu.version,
      deadline: state.deadline, slot: state.slot._id, startsAt: state.slot.startsAt, endsAt: state.slot.endsAt, meals, selectionSource: "CUSTOMER", selectedAt: now,
    }], { session });
    await SubscriptionConsent.create([consentOf(subscription, state, { kind: "ENROLL", requestId: context.requestId })], { session });
    await recordSubscriptionEvent(session, subscription._id, { type: "ENROLLED", source: "customer", actor: user, requestId: context.requestId });
    await book(session, subscription._id);
    return subscription._id;
  });
  const subscription = await Subscription.findById(id);
  if (subscription.billingMode === "AUTO_RENEWAL") await ensureProviderSubscription(id, provider);
  else await refreshCycles(subscription, config);
  return { created: !replayed, subscription: await readSubscription(user, id, config, provider) };
}

/* ---------- Reading ---------- */

async function ownSubscription(user, id, session = null) {
  const subscription = await Subscription.findOne({ _id: id, user }).session(session);
  if (!subscription) throw new AppError(404, "SUBSCRIPTION_NOT_FOUND", "This subscription was not found.");
  return subscription;
}

async function ownCycle(subscription, cycleId, session = null) {
  const cycle = await SubscriptionCycle.findOne({ _id: cycleId, subscription: subscription._id }).session(session);
  if (!cycle) throw new AppError(404, "CYCLE_NOT_FOUND", "This delivery was not found.");
  return cycle;
}

const editable = (cycle, subscription, now = new Date()) => delivering.includes(subscription.status) && ["UPCOMING", "SELECTION_REQUIRED"].includes(cycle.status)
  && !cycle.checkoutSession && Boolean(cycle.menu) && cycle.deadline > now;

const mealView = ({ mealKit, quantity, addOns = [], name }) => ({ productId: String(mealKit), quantity, name, addOns: addOns.map(({ code, quantity: count }) => ({ addOnId: code, quantity: count })) });

const rank = { UPCOMING: true, SELECTION_REQUIRED: true, LOCKED: true, AWAITING_PAYMENT: true, FAILED: true };

export function cycleView(cycle, subscription, orders = new Map(), now = new Date()) {
  const order = cycle.order && orders.get(String(cycle.order));
  const open = rank[cycle.status] && cycle.date >= dayOf(now);
  const manual = subscription.billingMode === "MANUAL_RENEWAL";
  const chosen = cycle.meals.length ? cycle.meals : subscription.useDefaults && open ? subscription.meals : [];
  return {
    id: String(cycle._id), date: cycle.date, status: cycle.status, version: cycle.__v ?? 0,
    ...(cycle.reason && { reason: { code: cycle.reason, message: cycleReasons[cycle.reason] } }),
    ...(cycle.deadline && { selectionDeadline: cycle.deadline }), ...(cycle.menu && { menuId: String(cycle.menu), menuVersion: cycle.menuVersion }),
    ...(cycle.startsAt && { window: windowText(cycle) }),
    meals: chosen.map(mealView), ...(chosen.length && { selection: cycle.meals.length ? cycle.selectionSource : "DEFAULT" }),
    ...(cycle.pricing && { pricing: cycle.pricing.toObject?.() ?? cycle.pricing }),
    ...(cycle.checkoutSession && cycle.status === "AWAITING_PAYMENT" && { checkoutSessionId: String(cycle.checkoutSession) }),
    ...(order && { order: { orderNumber: order.orderNumber, status: order.status, ...(order.paymentStatus && { paymentStatus: order.paymentStatus }) } }),
    can: {
      choose: Boolean(editable(cycle, subscription, now)),
      pay: Boolean(open && manual && delivering.includes(subscription.status) && ["UPCOMING", "LOCKED", "AWAITING_PAYMENT", "FAILED"].includes(cycle.status) && cycle.menu && chosen.length),
      skip: Boolean(open && manual && delivering.includes(subscription.status)),
    },
  };
}

async function ordersOf(cycles) {
  const ids = cycles.map(({ order }) => order).filter(Boolean);
  if (!ids.length) return new Map();
  const [orders, payments] = await Promise.all([Order.find({ _id: { $in: ids } }).select("orderNumber status").lean(), Payment.find({ order: { $in: ids } }).select("order status").lean()]);
  return new Map(orders.map((order) => [String(order._id), { ...order, paymentStatus: payments.find((payment) => String(payment.order) === String(order._id))?.status }]));
}

const running = (subscription) => !endedSubscriptions.includes(subscription.status);

/** What can be done now. The API checks every action again. */
function actions(subscription, provider) {
  const manual = subscription.billingMode === "MANUAL_RENEWAL", { status, pending } = subscription;
  const idle = running(subscription) && !pending;
  return {
    pause: idle && ["ACTIVE", "PAST_DUE"].includes(status) && (manual || subscription.provider?.status === "active"),
    resume: idle && status === "PAUSED",
    cancel: running(subscription) && status !== "CANCEL_REQUESTED",
    changePlan: idle && manual && delivering.includes(status),
    changeAddress: idle && status !== "AWAITING_AUTHORIZATION",
    authorize: Boolean(launchInfo(subscription, provider)),
  };
}

async function summaryView(subscription, config, provider, cycles) {
  const plan = await planVersion(subscription.plan, subscription.planVersion);
  const today = dayOf(new Date());
  const upcoming = cycles.filter((cycle) => cycle.date >= today);
  const next = upcoming.find((cycle) => cycle.status === "ORDER_CONFIRMED" || rank[cycle.status]);
  const automatic = subscription.billingMode === "AUTO_RENEWAL";
  return {
    id: subscription.id, reference: subscription.reference, status: subscription.status, billingMode: subscription.billingMode, version: subscription.__v ?? 0,
    planId: String(subscription.plan), planName: plan?.name ?? "Box plan", planVersion: subscription.planVersion,
    frequency: subscription.frequency, servings: subscription.servings, mealsPerBox: subscription.mealsPerBox,
    deliveryTime: subscription.deliveryTime, addressId: String(subscription.address), startDate: subscription.startDate, useDefaults: subscription.useDefaults,
    amounts: subscription.agreement.toObject(), amountsAre: automatic ? "fixed" : "estimate",
    ...(next && { nextDelivery: { date: next.date, status: next.status } }),
    // Manual renewal charges nothing by itself, so there is no next payment date to promise.
    ...(automatic && subscription.status === "ACTIVE" && subscription.provider.chargeAt && { nextPayment: { at: subscription.provider.chargeAt, amountMinor: subscription.agreement.totalMinor } }),
    ...(subscription.pending && { pending: { type: subscription.pending.type, since: subscription.pending.requestedAt } }),
    ...(subscription.notice && { notice: { code: subscription.notice.code, message: subscription.notice.message, at: subscription.notice.at } }),
    ...(subscription.cancellation && { cancellation: { source: subscription.cancellation.source, requestedAt: subscription.cancellation.requestedAt, ...(subscription.cancellation.effectiveAt && { effectiveAt: subscription.cancellation.effectiveAt }) } }),
    actions: actions(subscription, provider), createdAt: subscription.createdAt,
  };
}

const upcomingCycles = (subscription, limit = 40) => SubscriptionCycle.find({ subscription: subscription._id, date: { $gte: dayOf(new Date()) } }).sort({ date: 1 }).limit(limit);

export async function listSubscriptions(user, config, provider) {
  const rows = await Subscription.find({ user }).sort({ createdAt: -1, _id: -1 }).limit(50);
  const views = [];
  for (const subscription of rows) views.push(await summaryView(subscription, config, provider, await upcomingCycles(subscription, 8)));
  return views;
}

export async function readSubscription(user, id, config, provider) {
  let subscription = await ownSubscription(user, id);
  // Deadlines that have passed are applied before anything is shown.
  if (running(subscription)) {
    await refreshCycles(subscription, config);
    subscription = await ownSubscription(user, id);
  }
  const cycles = await upcomingCycles(subscription);
  const orders = await ordersOf(cycles);
  const history = await SubscriptionEvent.find({ subscription: subscription._id }).sort({ createdAt: -1, _id: -1 }).limit(30).lean();
  const launch = launchInfo(subscription, provider);
  return {
    ...await summaryView(subscription, config, provider, cycles),
    meals: subscription.meals.map(mealView),
    cycles: cycles.slice(0, 8).map((cycle) => cycleView(cycle, subscription, orders)),
    history: history.map(({ type, source, createdAt, note }) => ({ type, source, at: createdAt, ...(note && { note }) })),
    ...(launch && { authorization: launch }),
    ...(subscription.provider?.shortUrl && ["PAST_DUE", "ACTIVE"].includes(subscription.status) && { paymentMethodUrl: subscription.provider.shortUrl }),
    ...(subscription.status === "AWAITING_AUTHORIZATION" && !launch && { setupPending: true }),
  };
}

export async function listCycles(user, id, { page, limit }, config) {
  const subscription = await ownSubscription(user, id);
  const filter = { subscription: subscription._id };
  const [cycles, total] = await Promise.all([SubscriptionCycle.find(filter).sort({ date: -1 }).skip((page - 1) * limit).limit(limit), SubscriptionCycle.countDocuments(filter)]);
  const orders = await ordersOf(cycles);
  return { data: cycles.map((cycle) => cycleView(cycle, subscription, orders)), meta: pageMeta(page, limit, total) };
}

/* ---------- Changes ---------- */

function requireVersion(record, version) {
  if ((record.__v ?? 0) !== version) throw new AppError(409, "SUBSCRIPTION_CHANGED", "This subscription changed. Refresh it and try again.");
}

function requireState(subscription, states) {
  if (!states.includes(subscription.status) || subscription.pending) {
    throw new AppError(409, "INVALID_SUBSCRIPTION_STATE", "This is not possible for the subscription in its present state.");
  }
}

const paying = () => new AppError(409, "PAYMENT_IN_PROGRESS", "A payment is in progress for a delivery. Finish it, or cancel that checkout first.");
const unsupported = (message) => new AppError(409, "PROVIDER_ACTION_UNSUPPORTED", message);
const by = (user) => ({ actor: user, service: "subscriptions" });

export async function chooseMeals(user, id, cycleId, input, context, config, provider) {
  const before = await ownSubscription(user, id);
  if (running(before)) await refreshCycles(before, config);
  await commerceTransaction(async (session) => {
    const subscription = await ownSubscription(user, id, session), cycle = await ownCycle(subscription, cycleId, session);
    requireVersion(cycle, input.version);
    if (!editable(cycle, subscription)) throw new AppError(409, "CYCLE_NOT_EDITABLE", "The meals of this delivery can no longer be changed.");
    const meals = toMeals(input.meals);
    const menu = await menuVersion(cycle.menu, cycle.menuVersion, session);
    const problems = await choiceProblems(subscription, menu, meals, session);
    const plan = await planVersion(subscription.plan, subscription.planVersion, session);
    const { boxes: [result] } = await measureBasket({ boxes: [{ ref: cycle.id, plan, menu, servings: subscription.servings, meals, subscription: true }] }, session);
    const all = [...problems, ...result.issues.filter(({ code }) => !problems.some((known) => known.code === code))];
    if (all.length || !result.price) {
      throw new AppError(422, "INVALID_BOX", all[0]?.message ?? "This box is not possible.", all.map(({ code, message }) => ({ field: "body.meals", code, message })));
    }
    cycle.set({ meals: meals.map((meal, index) => ({ ...meal, seenRevision: result.meals[index].revision, name: result.meals[index].name })), selectionSource: "CUSTOMER", selectedAt: new Date() });
    moveCycle(cycle, "UPCOMING", cycle.slot ? undefined : "NO_WINDOW");
    await cycle.save({ session });
    await recordSubscriptionEvent(session, subscription._id, { type: "SELECTION_CHANGED", cycle: cycle._id, source: "customer", actor: user, requestId: context.requestId });
  });
  return readSubscription(user, id, config, provider);
}

export async function renew(user, id, cycleId, { slotId }, context, config) {
  const subscription = await ownSubscription(user, id);
  if (subscription.billingMode === "AUTO_RENEWAL") throw new AppError(409, "AUTOMATIC_PAYMENT", "This box is paid automatically. No other payment is needed.");
  await ownCycle(subscription, cycleId);
  const requestFingerprint = fingerprintOf(["RENEW", cycleId, slotId ?? null]);
  const previous = await CheckoutSession.findOne({ user, idempotencyKey: context.key });
  if (previous) {
    requireSameRequest({ fingerprint: previous.requestFingerprint }, requestFingerprint);
    return { created: false, checkout: await sessionView(previous, config) };
  }
  await refreshCycles(subscription, config);
  const checkout = await prepareCycleCheckout(cycleId, {
    slotId, key: context.key, requestFingerprint, until: Date.now() + config.checkout.holdSeconds * 1000,
    context: { actor: user, service: "checkout", requestId: context.requestId },
  }, config);
  return { created: checkout.idempotencyKey === context.key, checkout: await sessionView(checkout, config) };
}

export async function skipCycle(user, id, cycleId, input, context, config, provider) {
  const subscription = await ownSubscription(user, id);
  if (subscription.billingMode === "AUTO_RENEWAL") throw unsupported("A single delivery cannot be skipped with automatic payment. Pause or cancel before the charge instead.");
  await perform({ actor: user, key: context.key, kind: "SKIP", input: [id, cycleId, input] }, async (session) => {
    const current = await ownSubscription(user, id, session), cycle = await ownCycle(current, cycleId, session);
    requireState(current, delivering);
    requireVersion(cycle, input.version);
    if (!openCycles.includes(cycle.status) || cycle.date < dayOf(new Date())) throw new AppError(409, "CYCLE_NOT_EDITABLE", "This delivery can no longer be skipped. An order is cancelled in your orders.");
    if (await paymentUnderWay(current._id, session, cycle._id)) throw paying();
    await closeCycles(current, "CUSTOMER_SKIPPED", by(user), session, { _id: cycle._id });
    await recordSubscriptionEvent(session, current._id, { type: "DELIVERY_SKIPPED", cycle: cycle._id, source: "customer", actor: user, requestId: context.requestId });
    return current._id;
  });
  return readSubscription(user, id, config, provider);
}

export async function pauseSubscription(user, id, input, context, config, provider) {
  const { replayed } = await perform({ actor: user, key: context.key, kind: "PAUSE", input: [id, input] }, async (session) => {
    const subscription = await ownSubscription(user, id, session);
    requireVersion(subscription, input.version);
    requireState(subscription, ["ACTIVE", "PAST_DUE"]);
    if (subscription.billingMode === "MANUAL_RENEWAL") {
      if (await paymentUnderWay(subscription._id, session)) throw paying();
      moveSubscription(subscription, "PAUSED");
      subscription.pausedAt = new Date();
      await closeCycles(subscription, "PAUSED", by(user), session);
    } else {
      if (subscription.provider.status !== "active") throw unsupported("The payment service can pause only a subscription that is charging already. You can cancel instead.");
      subscription.set({ pending: { type: "PAUSE", requestedAt: new Date(), previousStatus: subscription.status } });
      moveSubscription(subscription, "PAUSE_REQUESTED");
    }
    await subscription.save({ session });
    await recordSubscriptionEvent(session, subscription._id, { type: "PAUSE_ASKED", source: "customer", actor: user, note: input.reason, requestId: context.requestId });
    return subscription._id;
  });
  if (!replayed) await sendRequest(id, config, provider);
  return readSubscription(user, id, config, provider);
}

export async function resumeSubscription(user, id, input, context, config, provider) {
  if (!config.subscriptions.enabled) throw unavailable();
  const { replayed } = await perform({ actor: user, key: context.key, kind: "RESUME", input: [id, input] }, async (session) => {
    const subscription = await ownSubscription(user, id, session);
    requireVersion(subscription, input.version);
    requireState(subscription, ["PAUSED"]);
    if (subscription.billingMode === "MANUAL_RENEWAL") {
      moveSubscription(subscription, "ACTIVE");
      subscription.pausedAt = undefined;
      await reviveCycles(subscription, ["PAUSED"], session);
      await book(session, subscription._id);
    } else {
      subscription.set({ pending: { type: "RESUME", requestedAt: new Date(), previousStatus: subscription.status } });
    }
    await subscription.save({ session });
    await recordSubscriptionEvent(session, subscription._id, { type: "RESUME_ASKED", source: "customer", actor: user, requestId: context.requestId });
    return subscription._id;
  });
  if (!replayed) await sendRequest(id, config, provider);
  return readSubscription(user, id, config, provider);
}

export async function cancelSubscription(user, id, input, context, config, provider) {
  const { replayed } = await perform({ actor: user, key: context.key, kind: "CANCEL", input: [id, input] }, async (session) => {
    const subscription = await ownSubscription(user, id, session);
    requireVersion(subscription, input.version);
    if (!running(subscription) || subscription.status === "CANCEL_REQUESTED") {
      throw new AppError(409, "INVALID_SUBSCRIPTION_STATE", "This subscription is cancelled already, or the request is under way.");
    }
    const now = new Date();
    subscription.cancellation = { source: "customer", reason: input.reason, requestedAt: now };
    // Without a subscription at the gateway that could charge, there is nothing to wait for.
    if (subscription.billingMode === "MANUAL_RENEWAL" || !subscription.provider.subscriptionId) {
      subscription.cancellation.effectiveAt = now;
      subscription.pending = undefined;
      moveSubscription(subscription, "CANCELLED");
      await closeCycles(subscription, "CANCELLED", by(user), session);
    } else {
      const previousStatus = subscription.pending?.previousStatus ?? subscription.status;
      subscription.set({ pending: { type: "CANCEL", requestedAt: now, previousStatus } });
      moveSubscription(subscription, "CANCEL_REQUESTED");
    }
    await subscription.save({ session });
    await recordSubscriptionEvent(session, subscription._id, { type: "CANCEL_ASKED", source: "customer", actor: user, note: input.reason, requestId: context.requestId });
    return subscription._id;
  });
  if (!replayed) await sendRequest(id, config, provider);
  return readSubscription(user, id, config, provider);
}

/** Deliveries that have no order go back to the start, so that they follow the new details. */
async function resetCycles(subscription, context, session, { keepMeals }) {
  const open = await SubscriptionCycle.find({ subscription: subscription._id, status: { $in: openCycles }, date: { $gte: dayOf(new Date()) } }).select("_id checkoutSession deadline").session(session).lean();
  for (const { _id, checkoutSession, deadline } of open) {
    // A locked choice keeps its menu. It is checked again when it is paid.
    if (keepMeals && deadline && deadline <= new Date()) continue;
    if (checkoutSession) await endHeld(checkoutSession, "CANCELLED", "SUBSCRIPTION_CHANGED", context, session);
    const cycle = await SubscriptionCycle.findById(_id).session(session);
    moveCycle(cycle, "UPCOMING");
    cycle.set({ menu: undefined, menuVersion: undefined, deadline: undefined, slot: undefined, startsAt: undefined, endsAt: undefined, items: [], pricing: undefined, ...(!keepMeals && { meals: [], selectionSource: undefined, selectedAt: undefined }) });
    await cycle.save({ session });
  }
}

async function changeAddress(subscription, addressId, config, session) {
  const address = await ownedAddress(subscription.user, addressId, session);
  const zone = await zoneFor(address.postalCode, session);
  if (!zone) throw new AppError(409, "NOT_SERVICEABLE", "We do not deliver to the PIN code of this address.");
  const plan = await planVersion(subscription.plan, subscription.planVersion, session);
  if (plan.zones.length && !plan.zones.some((id) => String(id) === String(zone._id))) throw new AppError(409, "BOX_NOT_DELIVERABLE", `${plan.name} is not delivered to this area.`);
  if (subscription.billingMode === "AUTO_RENEWAL") {
    const { subtotalMinor, deliveryMinor } = subscription.agreement;
    const fee = plan.freeDelivery ? 0 : deliveryCharge(zone, {}, subtotalMinor).deliveryMinor;
    if (fee > deliveryMinor) throw new AppError(409, "AGREEMENT_CHANGED", "Delivery to this address costs more than your automatic payment covers. Cancel and subscribe again to use it.");
  }
  subscription.set({ address: address._id, zone: zone._id });
}

async function changePlan(user, subscription, change, context, config, provider, session) {
  if (subscription.billingMode === "AUTO_RENEWAL") throw unsupported("The plan of a subscription with automatic payment cannot be changed. Cancel it and subscribe again.");
  const input = { ...change, billingMode: subscription.billingMode, addressId: String(subscription.address), ref: subscription.id };
  const state = await enrollmentState(user, input, config, provider, { session });
  requireAccepted(state, input);
  const meals = acceptedMeals(state), items = state.lines.map(orderLine);
  const rescheduled = change.frequency !== subscription.frequency;
  subscription.set({
    plan: state.plan.plan, planVersion: state.plan.version, frequency: change.frequency, servings: change.servings,
    mealsPerBox: meals.reduce((sum, { quantity }) => sum + quantity, 0), meals, baselineItems: items, agreement: state.agreement,
    deliveryTime: state.deliveryTime, policyVersion: subscriptionTerms.version, consentedAt: new Date(), ...(rescheduled && { anchorDate: state.startDate }),
  });
  await resetCycles(subscription, by(user), session, { keepMeals: false });
  if (rescheduled) {
    const schedule = occurrencesBetween(state.startDate, change.frequency, dayOf(new Date()), "9999-12-31", 60).map(({ date }) => date);
    await closeCycles(subscription, "SCHEDULE_CHANGED", by(user), session, { date: { $gte: dayOf(new Date()), $nin: schedule } });
    await SubscriptionCycle.updateMany({ subscription: subscription._id, status: "SKIPPED", reason: "SCHEDULE_CHANGED", date: { $in: schedule } }, { $set: { status: "UPCOMING" }, $unset: { reason: 1 } }, { session });
  }
  await SubscriptionConsent.create([consentOf(subscription, state, { kind: "PLAN_CHANGE", requestId: context.requestId })], { session });
}

export async function updatePreferences(user, id, input, context, config, provider) {
  await commerceTransaction(async (session) => {
    const subscription = await ownSubscription(user, id, session);
    requireVersion(subscription, input.version);
    requireState(subscription, ["ACTIVE", "PAUSED", "PAST_DUE"]);
    if (await paymentUnderWay(subscription._id, session)) throw paying();
    if (input.plan) {
      requireState(subscription, delivering);
      await changePlan(user, subscription, input.plan, context, config, provider, session);
    }
    const moved = input.addressId && input.addressId !== String(subscription.address);
    if (moved) await changeAddress(subscription, input.addressId, config, session);
    if (input.deliveryTime && input.deliveryTime !== subscription.deliveryTime) {
      const slots = await DeliverySlot.find({ zone: subscription.zone, status: "active", startsAt: { $gt: new Date() } }).select("startsAt").limit(200).session(session).lean();
      if (!slots.some((slot) => timeOf(slot.startsAt) === input.deliveryTime)) throw new AppError(422, "INVALID_WINDOW", "No delivery window starts at this time in your area.");
      subscription.deliveryTime = input.deliveryTime;
    }
    if (input.useDefaults !== undefined) subscription.useDefaults = input.useDefaults;
    if (input.meals) {
      // The usual box. It is checked against a menu again each time it is used.
      const versions = await visibleVersions(new Date(), session);
      const menu = versions.find((version) => menuOfDate(versions, subscription, version.startDate) === version);
      const meals = toMeals(input.meals);
      if (!menu) throw new AppError(409, "MENU_CLOSED", "There is no weekly menu to choose from at the moment.");
      const problems = await choiceProblems(subscription, menu, meals, session);
      if (problems.length) throw new AppError(422, "INVALID_BOX", problems[0].message, problems.map(({ code, message }) => ({ field: "body.meals", code, message })));
      const plan = await planVersion(subscription.plan, subscription.planVersion, session);
      const { boxes: [result] } = await measureBasket({ boxes: [{ ref: subscription.id, plan, menu, servings: subscription.servings, meals, subscription: true }] }, session);
      subscription.meals = meals.map((meal, index) => ({ ...meal, seenRevision: result.meals[index].revision, name: result.meals[index].name }));
    }
    if (moved || (input.deliveryTime && !input.plan)) await resetCycles(subscription, by(user), session, { keepMeals: true });
    await subscription.save({ session });
    await book(session, subscription._id);
    await recordSubscriptionEvent(session, subscription._id, { type: input.plan ? "PLAN_CHANGED" : "PREFERENCES_CHANGED", source: "customer", actor: user, requestId: context.requestId });
  });
  return readSubscription(user, id, config, provider);
}

/** The browser reports a finished authorisation. The signature and the gateway's own record both have to agree. */
export async function verifyAuthorization(user, id, input, context, config, provider) {
  const subscription = await ownSubscription(user, id);
  if (subscription.billingMode !== "AUTO_RENEWAL") throw new AppError(409, "INVALID_SUBSCRIPTION_STATE", "This subscription is not paid automatically.");
  if (!provider || provider.mode !== subscription.provider.account) throw new AppError(503, "PAYMENT_METHOD_UNAVAILABLE", "Online payment is not available.");
  const stored = subscription.provider.subscriptionId;
  if (!stored || input.razorpaySubscriptionId !== stored || !provider.verifySubscription(stored, input.razorpayPaymentId, input.razorpaySignature)) {
    throw new AppError(400, "PAYMENT_SIGNATURE_INVALID", "This confirmation could not be verified. Check the status of your subscription.");
  }
  await recordSubscriptionEvent(null, subscription._id, { type: "AUTHORIZATION_REPORTED", source: "customer", actor: user, requestId: context.requestId });
  try {
    await syncSubscription(subscription._id, config, provider);
  } catch (error) {
    if (error.name !== "ProviderError") throw error;
    // The job asks again. Until the gateway confirms it, the subscription stays as it is.
  }
  await SubscriptionJob.updateOne({ subscription: subscription._id }, { $set: { status: "due", attempts: 0, nextRunAt: new Date(Date.now() + 30_000) } });
  return readSubscription(user, id, config, provider);
}
