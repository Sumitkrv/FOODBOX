import {
  CheckoutSession, CommunicationConsent, MealKit, Order, Payment, Subscription, SubscriptionCycle, UserPreferences, Wishlist,
} from "../models/index.js";
import { dayEnd, dayOf, dayStart } from "../utils/india-time.js";
import { openRefundStatuses, uncollected } from "../utils/payment-fields.js";
import { endedSubscriptions, openCycles } from "../utils/subscription-fields.js";
import { userProfile } from "./auth-accounts.js";
import { productCards } from "./catalog.js";
import { availableDocument, documentLabels, masked, paymentView } from "./payment-reads.js";

/*
 * Read-only customer dashboard, paginated payment history, shopping preferences, communication
 * consent, and transparent rule-based meal recommendations. Nothing here reserves stock, modifies
 * orders/subscriptions, or initiates payments.
 */

const activeOrderStatuses = ["pending_payment", "confirmed", "preparing", "packed", "dispatched", "out_for_delivery", "exception"];

/**
 * Aggregates bounded, owner-scoped account summaries directly from persisted records.
 * Subscription-linked orders are counted once inside `orders`.
 */
export async function getDashboard(user, config, now = new Date()) {
  const userId = user._id;
  const today = dayOf(now);

  const [
    totalOrders,
    activeOrders,
    completedDeliveries,
    recentOrders,
    upcomingOrder,
    activeSubscriptions,
    pendingRenewals,
    upcomingCycles,
    wishlistCount,
    openCheckout,
    myOrderIds,
    openCheckoutExists,
  ] = await Promise.all([
    Order.countDocuments({ user: userId }),
    Order.countDocuments({ user: userId, status: { $in: activeOrderStatuses } }),
    Order.countDocuments({ user: userId, status: "delivered" }),
    Order.find({ user: userId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(5)
      .select("orderNumber status paymentMethod pricing.totalMinor createdAt delivery.date delivery.label subscription")
      .lean(),
    Order.findOne({ user: userId, status: { $in: activeOrderStatuses }, "delivery.date": { $gte: today } })
      .sort({ "delivery.startsAt": 1, _id: 1 })
      .select("orderNumber status delivery.date delivery.label delivery.startsAt subscription")
      .lean(),
    Subscription.countDocuments({ user: userId, status: "ACTIVE" }),
    Subscription.countDocuments({ user: userId, status: { $in: ["AWAITING_AUTHORIZATION", "PAST_DUE"] } }),
    SubscriptionCycle.find({ user: userId, status: { $in: openCycles }, date: { $gte: today } })
      .sort({ date: 1, _id: 1 })
      .limit(5)
      .select("subscription date status deadline menu pricing.totalMinor")
      .lean(),
    Wishlist.countDocuments({ user: userId }),
    CheckoutSession.findOne({ user: userId, holder: "cart", status: "HELD", expiresAt: { $gt: now } })
      .select("expiresAt pricing.totalMinor")
      .lean(),
    Order.find({ user: userId }).sort({ createdAt: -1 }).limit(200).select("_id orderNumber status").lean(),
    CheckoutSession.exists({ user: userId, status: "HELD", expiresAt: { $gt: now } }),
  ]);

  const orderById = new Map(myOrderIds.map((order) => [String(order._id), order]));
  const orderIds = myOrderIds.map(({ _id }) => _id);

  const [recentPayments, allUserPayments, nextAutoSub] = await Promise.all([
    orderIds.length
      ? Payment.find({ order: { $in: orderIds }, status: { $in: ["captured", "collected", "partially_refunded", "refunded"] } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(5)
        .lean()
      : [],
    orderIds.length
      ? Payment.find({ order: { $in: orderIds } })
        .select("order status method amountMinor capturedMinor refundedMinor refundPendingMinor refundDueMinor exception")
        .lean()
      : [],
    Subscription.findOne({ user: userId, status: "ACTIVE", billingMode: "AUTO_RENEWAL", "provider.chargeAt": { $gte: now } })
      .sort({ "provider.chargeAt": 1 })
      .select("reference provider.chargeAt agreement.totalMinor")
      .lean(),
  ]);

  let pendingVerification = 0;
  let outstandingCodMinor = 0;
  let pendingRefundMinor = 0;
  let refundDueMinor = 0;
  let exceptions = 0;
  for (const payment of allUserPayments) {
    const order = orderById.get(String(payment.order));
    if (payment.status === "authorized") pendingVerification += 1;
    if (payment.method === "cod" && uncollected.includes(payment.status) && order?.status !== "cancelled") {
      outstandingCodMinor += payment.amountMinor ?? 0;
    }
    pendingRefundMinor += payment.refundPendingMinor ?? 0;
    refundDueMinor += payment.refundDueMinor ?? 0;
    if (payment.exception?.code) exceptions += 1;
  }

  return {
    generatedAt: now,
    profile: userProfile(user),
    orders: {
      countingPolicy: "Counts every order placed by this account, including orders created from subscription cycles (counted once each).",
      total: totalOrders,
      active: activeOrders,
      delivered: completedDeliveries,
      recent: recentOrders.map((order) => ({
        orderNumber: order.orderNumber,
        status: order.status,
        paymentMethod: order.paymentMethod,
        totalMinor: order.pricing.totalMinor,
        createdAt: order.createdAt,
        ...(order.delivery?.date && { deliveryDate: order.delivery.date, deliveryLabel: order.delivery.label }),
        fromSubscription: Boolean(order.subscription),
      })),
      ...(upcomingOrder && {
        upcomingDelivery: {
          orderNumber: upcomingOrder.orderNumber,
          status: upcomingOrder.status,
          date: upcomingOrder.delivery.date,
          label: upcomingOrder.delivery.label,
        },
      }),
    },
    subscriptions: {
      active: activeSubscriptions,
      pendingRenewals,
      upcomingCycles: upcomingCycles.map((cycle) => ({
        id: String(cycle._id),
        subscriptionId: String(cycle.subscription),
        date: cycle.date,
        status: cycle.status,
        ...(cycle.deadline && { deadline: cycle.deadline }),
        ...(cycle.pricing?.totalMinor !== undefined && { totalMinor: cycle.pricing.totalMinor }),
      })),
      ...(nextAutoSub?.provider?.chargeAt && {
        nextExpectedPayment: {
          reference: nextAutoSub.reference,
          at: nextAutoSub.provider.chargeAt,
          amountMinor: nextAutoSub.agreement.totalMinor,
        },
      }),
    },
    shopping: {
      wishlistCount,
      hasOpenCheckout: Boolean(openCheckoutExists),
      ...(openCheckout && {
        openCheckout: {
          id: String(openCheckout._id),
          expiresAt: openCheckout.expiresAt,
          totalMinor: openCheckout.pricing.totalMinor,
        },
      }),
    },
    payments: {
      pendingVerification,
      outstandingCodMinor,
      pendingRefundMinor,
      refundDueMinor,
      exceptions,
      recentVerified: recentPayments.map((payment) => {
        const order = orderById.get(String(payment.order));
        return {
          orderNumber: order?.orderNumber,
          status: payment.status,
          method: payment.method,
          capturedMinor: payment.capturedMinor ?? 0,
          refundedMinor: payment.refundedMinor ?? 0,
          at: payment.capturedAt ?? payment.createdAt,
          ...(payment.providerPaymentId && { reference: masked(payment.providerPaymentId) }),
        };
      }),
    },
    features: {
      subscriptionsEnabled: Boolean(config.subscriptions.enabled),
      dataExportEnabled: Boolean(config.account?.dataExportEnabled),
      accountClosureEnabled: Boolean(config.account?.closureEnabled),
      emailAvailable: config.emailMode !== "off",
      phoneVerificationAvailable: false,
    },
  };
}

/* ---------- Customer payment history ---------- */

export async function getCustomerPayments(userId, { page, limit, status, method, from, to }) {
  const userOrders = await Order.find({ user: userId }).select("_id orderNumber status").limit(2000).lean();
  if (!userOrders.length) return { data: [], meta: { page, limit, total: 0, totalPages: 1 } };
  const orderById = new Map(userOrders.map((order) => [String(order._id), order]));
  const filter = {
    order: { $in: userOrders.map(({ _id }) => _id) },
    ...(status && { status: uncollected.includes(status) ? { $in: uncollected } : status }),
    ...(method && { method }),
    ...((from || to) && { createdAt: { ...(from && { $gte: dayStart(from) }), ...(to && { $lt: dayEnd(to) }) } }),
  };

  const [rows, total] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Payment.countDocuments(filter),
  ]);

  const data = rows.map((payment) => {
    const order = orderById.get(String(payment.order));
    const kind = order && availableDocument(order, payment);
    const outstandingMinor = order?.status === "cancelled" || payment.capturedMinor > 0
      ? 0
      : payment.method === "cod"
        ? (uncollected.includes(payment.status) ? payment.amountMinor : 0)
        : order?.status === "pending_payment" ? payment.amountMinor : 0;
    return {
      orderNumber: order?.orderNumber,
      orderStatus: order?.status,
      ...paymentView(payment),
      outstandingMinor,
      ...(payment.instrument && { instrument: payment.instrument }),
      ...(payment.providerPaymentId && { reference: masked(payment.providerPaymentId) }),
      ...(kind && { document: { kind, label: documentLabels[kind] } }),
      createdAt: payment.createdAt,
    };
  });

  return { data, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/* ---------- Preferences & communication consent ---------- */

export async function getPreferences(userId) {
  const doc = await UserPreferences.findOne({ user: userId }).lean();
  if (!doc) {
    return {
      version: 0, dietTypes: [], cuisines: [], dietaryTags: [], preferredServings: null, preferredDeliveryTime: null, updatedAt: null,
    };
  }
  return {
    version: doc.__v ?? 0,
    dietTypes: doc.dietTypes ?? [],
    cuisines: doc.cuisines ?? [],
    dietaryTags: doc.dietaryTags ?? [],
    preferredServings: doc.preferredServings ?? null,
    preferredDeliveryTime: doc.preferredDeliveryTime ?? null,
    updatedAt: doc.updatedAt,
  };
}

export async function updatePreferences(userId, { version, ...changes }) {
  let doc = await UserPreferences.findOne({ user: userId });
  if (!doc) {
    if (version !== 0) {
      const error = new Error("Preferences changed.");
      error.status = 409;
      error.code = "PREFERENCES_CHANGED";
      throw error;
    }
    doc = new UserPreferences({ user: userId });
  } else if ((doc.__v ?? 0) !== version) {
    const error = new Error("Your preferences changed on another page. Refresh and try again.");
    error.status = 409;
    error.code = "PREFERENCES_CHANGED";
    throw error;
  }
  if (changes.dietTypes !== undefined) doc.dietTypes = [...new Set(changes.dietTypes)];
  if (changes.cuisines !== undefined) doc.cuisines = [...new Set(changes.cuisines)];
  if (changes.dietaryTags !== undefined) doc.dietaryTags = [...new Set(changes.dietaryTags)];
  if (changes.preferredServings !== undefined) doc.preferredServings = changes.preferredServings ?? undefined;
  if (changes.preferredDeliveryTime !== undefined) doc.preferredDeliveryTime = changes.preferredDeliveryTime ?? undefined;
  await doc.save();
  return getPreferences(userId);
}

export async function getCommunicationPreferences(userId) {
  const doc = await CommunicationConsent.findOne({ user: userId }).lean();
  return {
    version: doc?.__v ?? 0,
    promotionalEmail: Boolean(doc?.promotionalEmail),
    marketingEmail: Boolean(doc?.marketingEmail),
    subscriptionReminders: Boolean(doc?.subscriptionReminders),
    pushNotifications: Boolean(doc?.pushNotifications),
    promotionalUpdatedAt: doc?.promotionalUpdatedAt ?? null,
    marketingUpdatedAt: doc?.marketingUpdatedAt ?? null,
    remindersUpdatedAt: doc?.remindersUpdatedAt ?? null,
    pushUpdatedAt: doc?.pushUpdatedAt ?? null,
  };
}

export async function updateCommunicationPreferences(userId, { version, promotionalEmail, marketingEmail, subscriptionReminders, pushNotifications }) {
  const now = new Date();
  let doc = await CommunicationConsent.findOne({ user: userId });
  if (!doc) {
    if (version !== 0) {
      const error = new Error("Preferences changed.");
      error.status = 409;
      error.code = "PREFERENCES_CHANGED";
      throw error;
    }
    doc = new CommunicationConsent({ user: userId });
  } else if ((doc.__v ?? 0) !== version) {
    const error = new Error("Communication preferences changed on another page. Refresh and try again.");
    error.status = 409;
    error.code = "PREFERENCES_CHANGED";
    throw error;
  }
  if (promotionalEmail !== undefined) { doc.promotionalEmail = promotionalEmail; doc.promotionalUpdatedAt = now; }
  if (marketingEmail !== undefined) { doc.marketingEmail = marketingEmail; doc.marketingUpdatedAt = now; }
  if (subscriptionReminders !== undefined) { doc.subscriptionReminders = subscriptionReminders; doc.remindersUpdatedAt = now; }
  if (pushNotifications !== undefined) { doc.pushNotifications = pushNotifications; doc.pushUpdatedAt = now; }
  await doc.save();
  return getCommunicationPreferences(userId);
}

/* ---------- Transparent rule-based recommendations ---------- */

/**
 * Ranks currently published, available meal kits using explicit customer preferences and saved meals.
 * Never infers medical conditions, never treats unknown allergen data as allergen-free, and calls no external AI.
 */
export async function getRecommendations(userId) {
  const [prefs, wishlist] = await Promise.all([
    UserPreferences.findOne({ user: userId }).lean(),
    Wishlist.find({ user: userId }).select("mealKit").limit(50).lean(),
  ]);
  const hasPrefs = Boolean(
    prefs && (prefs.dietTypes?.length || prefs.cuisines?.length || prefs.dietaryTags?.length || prefs.preferredServings),
  );
  if (!hasPrefs) return { basedOnPreferences: false, items: [] };

  const filter = {
    status: "published",
    ...(prefs.dietTypes?.length && { "facts.diet": { $in: prefs.dietTypes } }),
  };
  const kits = await MealKit.find(filter)
    .select("slug name shortDescription photos recipe categories configurations addOns facts featured currency ratingAverage ratingCount")
    .limit(40)
    .lean();
  const cards = await productCards(kits);
  const wished = new Set(wishlist.map(({ mealKit }) => String(mealKit)));

  const ranked = [...cards.values()]
    .filter((card) => card.available)
    .map((card) => {
      const reasons = [];
      let score = 0;
      if (prefs.cuisines?.includes(card.cuisine)) { score += 3; reasons.push("Matches preferred cuisine"); }
      const tagMatches = (card.dietaryTags ?? []).filter((tag) => prefs.dietaryTags?.includes(tag));
      if (tagMatches.length) { score += tagMatches.length * 2; reasons.push("Matches saved dietary tags"); }
      if (prefs.preferredServings && card.variants.some((v) => v.available && v.servings === prefs.preferredServings)) {
        score += 2;
        reasons.push(`Available for ${prefs.preferredServings}`);
      }
      if (prefs.dietTypes?.includes(card.dietType)) { score += 1; reasons.push("Matches preferred diet"); }
      if (wished.has(card.id)) { score += 1; reasons.push("In your wishlist"); }
      return { card, score, reasons };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  return {
    basedOnPreferences: true,
    items: ranked.map(({ card, reasons }) => ({
      id: card.id,
      slug: card.slug,
      name: card.name,
      shortDescription: card.shortDescription,
      ...(card.image && { image: card.image }),
      dietType: card.dietType,
      ...(card.cuisine && { cuisine: card.cuisine }),
      priceMinor: card.offer?.priceMinor ?? card.priceRange.minMinor,
      reasons,
    })),
  };
}

/* ---------- Helper reused by closure & export ---------- */

export { endedSubscriptions, openRefundStatuses };
