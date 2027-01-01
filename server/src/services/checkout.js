import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { CheckoutSession, DeliveryZone, InventoryReservation, Order, Payment, Subscription } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { checkoutEndings } from "../utils/delivery-fields.js";
import { windowText } from "../utils/india-time.js";
import { addressSnapshot, ownedAddress } from "./addresses.js";
import { recordAudit } from "./audit.js";
import { boxDeliveryProblem } from "./boxes.js";
import { activeCart, assertCartVersion, cartTransaction, isEmptyCart, measureOwnBasket, priceCoupon, subtotal } from "./cart.js";
import { checkoutService, clearOverdue, endHeld, expireCheckout, holdOperation } from "./checkout-holds.js";
import { allocateDiscount, basisPoints } from "./coupon-rules.js";
import { confirmRedemption, holdRedemption } from "./coupons.js";
import { cycleSource } from "./cycle-basket.js";
import { confirmCycle, cycleOrderFields } from "./cycle-records.js";
import { requireDelivery, slotView } from "./delivery.js";
import { checkoutAmounts, closesAt, deliveryCharge } from "./delivery-rules.js";
import { previousOperation, recordEvent, recordOperation, retryDuplicate } from "./order-records.js";
import { itemView } from "./order-views.js";
import { blockedAllocations, commitReservation, ingredientsOfReservation, reserveInventory } from "./reservations.js";
import { commitSlot, holdSlot } from "./slot-holds.js";
import { stockChanged } from "./stock-changes.js";
import { fingerprintOf, requireSameRequest } from "./stock-ledger.js";
import { cycleReasons, maxOrderLines } from "../utils/subscription-fields.js";

/** Only what the operator switched on. An area can also leave out cash on delivery. */
export const paymentMethods = (config, zone) => [
  config.payments.onlineEnabled && config.payments.razorpay && { id: "online", label: "Pay online" },
  config.orders.codEnabled && zone?.codAvailable !== false && { id: "cod", label: "Cash on delivery" },
].filter(Boolean);
const noPaymentMethod = () => new AppError(503, "PAYMENT_METHOD_UNAVAILABLE", "Ordering is not open yet, because no way to pay is available. Your cart is saved.");
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/* ---------- The amounts and what they depend on ---------- */

/** Without a decision about tax, no total would be the real one. So there is no quote at all. */
function requireTaxPolicy(config) {
  if (!config.checkout.tax) {
    throw new AppError(503, "CHECKOUT_NOT_CONFIGURED", "Checkout is not open yet, because the shop has not set how taxes are charged. Your cart is saved.");
  }
  return config.checkout.tax;
}

/** Which tax setting amounts came from. */
export const pricingRevision = (tax) => createHash("sha256").update(JSON.stringify([tax.mode, tax.itemBps ?? null, tax.deliveryBps ?? null])).digest("hex").slice(0, 16);

const orderItems = (lines) => lines.map((line) => ({
  mealKit: line.kit.id, slug: line.kit.slug, name: line.kit.name,
  configurationSku: line.sku, configurationLabel: line.label, servings: line.servings, recipeVersion: line.recipeVersion,
  quantity: line.quantity, baseUnitAmountMinor: line.baseUnitAmountMinor, addOns: line.addOns, lineAmountMinor: line.lineAmountMinor,
  ...(line.box && { box: line.box }),
}));

/**
 * The lines as they are kept: each with its part of the discount and of the added tax, its recipe, and
 * its picture. The amounts follow from what the fingerprint covers, so they are not part of it.
 */
function snapshotLines(lines, items, shares, pricing, tax) {
  const net = lines.map((line) => ({ id: line.id, lineAmountMinor: line.lineAmountMinor - (shares?.get(line.id) ?? 0) }));
  const taxes = tax.mode === "additional" ? allocateDiscount(net, basisPoints(pricing.subtotalMinor - pricing.discountMinor, tax.itemBps)) : null;
  return lines.map((line, index) => {
    const discountMinor = shares?.get(line.id) ?? 0, taxMinor = taxes?.get(line.id) ?? 0;
    return { ...items[index], recipe: line.recipeId, contentRevision: line.revision, ...(line.kit.image && { image: line.kit.image }), discountMinor, taxMinor, totalMinor: line.lineAmountMinor - discountMinor + taxMinor };
  });
}

/** Stops at a line that cannot be delivered, or that the customer still has to decide about. */
function requireReady(lines) {
  const line = lines.find(({ issues }) => issues.length);
  if (!line) return;
  const { code, message } = line.blocker ?? line.issues[0], text = `${line.kit.name} — ${message}`;
  if (code === "INSUFFICIENT_STOCK") throw new AppError(409, "STOCK_UNAVAILABLE", text);
  if (code === "UNKNOWN_AVAILABILITY") throw new AppError(409, "STOCK_UNKNOWN", text);
  throw new AppError(409, "CART_REVIEW_REQUIRED", `${text} Review your cart first.`);
}

/** The cart as the source of a checkout. `cycle-basket.js` has the other source, one delivery of a subscription. */
const cartSource = (cart) => ({
  holder: "cart", hold: cart?.$locals.hold, fields: { cart: cart?._id, cartVersion: cart?.version },
  isEmpty: () => isEmptyCart(cart),
  measure: (session, until) => measureOwnBasket(cart, session, { until }),
  promotion: (lines, user, session) => priceCoupon(cart, lines, user, session),
});

/** The amounts of an agreement with automatic payment. The box must still cost what was authorised. */
function agreedAmounts(agreed, subtotalMinor, tax) {
  if (agreed.taxRevision !== pricingRevision(tax) || agreed.subtotalMinor !== subtotalMinor) {
    throw new AppError(409, "AGREEMENT_CHANGED", cycleReasons.AGREEMENT_CHANGED);
  }
  const { deliveryMinor, taxMinor, totalMinor, taxMode, includedTaxMinor } = agreed;
  return {
    charge: { baseFeeMinor: deliveryMinor, surchargeMinor: 0, free: !deliveryMinor, deliveryMinor, missingMinor: 0 },
    pricing: { currency: "INR", subtotalMinor, discountMinor: 0, deliveryMinor, taxMinor, totalMinor, taxMode, ...(Number.isInteger(includedTaxMinor) && { includedTaxMinor }) },
  };
}

/** What the shop charges today. Delivery is free of the area's fee when every line is from a plan that includes it. */
function presentAmounts({ zone, slot, lines, boxes, promotion, tax }) {
  const subtotalMinor = subtotal(lines);
  let charge = deliveryCharge(zone, slot, subtotalMinor);
  const included = new Set(boxes.filter(({ box }) => box.plan?.freeDelivery).map(({ ref }) => ref));
  if (lines.every((line) => line.box && included.has(line.box.ref))) charge = { ...charge, baseFeeMinor: 0, free: true, deliveryMinor: charge.surchargeMinor };
  if (charge.missingMinor) {
    throw new AppError(422, "MINIMUM_ORDER", `Deliveries to this area start at ${money.format(zone.minimumSubtotalMinor / 100)} of meal kits. Add ${money.format(charge.missingMinor / 100)} more.`);
  }
  return { charge, pricing: checkoutAmounts({ subtotalMinor, discountMinor: promotion?.discountMinor, deliveryMinor: charge.deliveryMinor, couponCode: promotion?.coupon.code, tax }) };
}

/**
 * Everything a checkout consists of, worked out from stored records only. The browser sends which
 * address, slot, and cart version it means, and nothing else. It reads and never reserves.
 * The fingerprint covers what the customer agrees to. A record that changed without effect on that,
 * such as a new internal name of an area, does not ask them again.
 */
export async function checkoutState(user, source, { addressId, slotId }, config, { session = null, accepted = false } = {}) {
  const tax = requireTaxPolicy(config), hold = source?.hold, now = new Date();
  if (!source || source.isEmpty()) throw new AppError(422, "EMPTY_CART", "Add a meal kit before checking out.");
  const address = await ownedAddress(user, addressId, session);
  const { zone, slot } = await requireDelivery({ postalCode: address.postalCode, slotId }, config, { session, hold, accepted, now });
  // The ingredients must still be usable when the box arrives, not only today.
  const { lines, boxes } = await source.measure(session, slot.endsAt);
  requireReady(lines);
  if (lines.length > maxOrderLines) throw new AppError(409, "CART_REVIEW_REQUIRED", `One order can hold up to ${maxOrderLines} lines. Order the boxes separately.`);
  for (const result of boxes) {
    const reason = boxDeliveryProblem(result, { zone: zone._id, date: slot.date });
    if (reason) throw new AppError(409, "BOX_NOT_DELIVERABLE", reason);
  }
  const promotion = await source.promotion(lines, user, session);
  if (promotion?.problem) throw new AppError(422, "INVALID_COUPON", promotion.problem.message);
  const { charge, pricing } = source.agreed ? agreedAmounts(source.agreed, subtotal(lines), tax) : presentAmounts({ zone, slot, lines, boxes, promotion, tax });
  const items = orderItems(lines), snapshot = addressSnapshot(address);
  const fingerprint = fingerprintOf({
    items, content: lines.map(({ revision }) => revision), pricing, address: [String(address._id), snapshot],
    slot: [String(slot._id), +slot.startsAt, +slot.endsAt], delivery: [charge.baseFeeMinor, charge.surchargeMinor],
  });
  return {
    lines, items: snapshotLines(lines, items, promotion?.shares, pricing, tax), pricing, charge, address, snapshot, zone, slot, coupon: promotion?.coupon, fingerprint,
    revisions: {
      products: lines.map((line) => ({ productId: line.productId, revision: line.pageRevision() })), ...(promotion && { coupon: promotion.coupon.__v ?? 0 }),
      zone: zone.__v ?? 0, slot: slot.__v ?? 0, pricing: pricingRevision(tax),
    },
  };
}

const chargeView = ({ baseFeeMinor, surchargeMinor, free }) => ({ feeMinor: baseFeeMinor, surchargeMinor, free });

function quoteView(cart, state, config) {
  const { items, pricing, charge, address, snapshot, zone, slot, fingerprint, revisions } = state;
  return {
    fingerprint, generatedAt: new Date(), items: items.map((item) => itemView(item)), pricing, charge: chargeView(charge), address: { id: address.id, ...snapshot }, slot: slotView(slot, zone),
    paymentMethods: paymentMethods(config, zone),
    holdSeconds: config.checkout.holdSeconds, revisions: { cart: cart.version, address: address.__v ?? 0, ...revisions },
  };
}

/** Prices the cart for an address and a slot. It writes nothing, however often it is asked. */
export async function quoteCheckout(user, input, config) {
  const cart = await activeCart(user);
  assertCartVersion(cart, input.version);
  return quoteView(cart, await checkoutState(user, cartSource(cart), input, config), config);
}

/* ---------- Checkout sessions ---------- */

/** What the customer may see. Batches, reservations, and internal references stay out. */
export async function sessionView(checkout, config) {
  const order = checkout.order && await Order.findById(checkout.order).select("orderNumber").lean();
  const open = checkout.status === "HELD";
  const zone = open && await DeliveryZone.findById(checkout.zone).select("codAvailable").lean();
  // Once an online payment started, its order waits, and no other way to pay is offered for this checkout.
  const waiting = checkout.paymentStartedAt && await Order.findOne({ checkoutSession: checkout._id }).select("orderNumber").lean();
  const paying = waiting && await Payment.findOne({ order: waiting._id }).select("status").lean();
  const { items, address, pricing, delivery } = checkout.toObject();
  return {
    id: checkout.id, status: checkout.status, ...(checkout.endReason && { reason: { code: checkout.endReason, message: checkoutEndings[checkout.endReason] } }),
    expiresAt: checkout.expiresAt, serverTime: new Date(), items: items.map((item) => itemView(item)), pricing, address: { id: String(checkout.addressId), ...address },
    delivery: { slotId: String(checkout.slot), ...delivery, label: windowText(delivery) },
    ...(checkout.cycle ? { subscription: { id: String(checkout.subscription), cycleId: String(checkout.cycle) } } : { cartVersion: checkout.cartVersion }),
    ...(open && { paymentMethods: paymentMethods(config, zone).filter(({ id }) => !paying || id === "online"), fingerprint: checkout.fingerprint }),
    ...(paying && { payment: { orderNumber: waiting.orderNumber, status: paying.status } }), ...(order && { orderNumber: order.orderNumber }), createdAt: checkout.createdAt, ...(checkout.endedAt && { endedAt: checkout.endedAt }),
  };
}

const endingFor = {
  CART_CHANGED: "CART_CHANGED", EMPTY_CART: "CART_CHANGED", ADDRESS_NOT_FOUND: "ADDRESS_CHANGED", NOT_SERVICEABLE: "DELIVERY_UNAVAILABLE", DELIVERY_PAUSED: "DELIVERY_UNAVAILABLE",
  SLOT_UNAVAILABLE: "SLOT_UNAVAILABLE", STOCK_UNAVAILABLE: "ITEM_UNAVAILABLE", STOCK_UNKNOWN: "ITEM_UNAVAILABLE", INVALID_COUPON: "COUPON_UNAVAILABLE",
  BOX_NOT_DELIVERABLE: "DELIVERY_UNAVAILABLE",
};

/** Why an open checkout may not continue, or null. It compares the accepted checkout with the shop as it is now. */
export async function checkoutProblem(checkout, config, session = null) {
  // A payment is under way for exactly what was accepted. Only stock that may not be used ends it here;
  // changes by an administrator that would end it do so themselves.
  if (checkout.paymentStartedAt) {
    const held = await InventoryReservation.findById(checkout.inventoryReservation).session(session);
    return held?.state !== "HELD" || (await blockedAllocations(held, session, checkout.delivery.endsAt)).length ? "ITEM_UNAVAILABLE" : null;
  }
  let source;
  if (checkout.cycle) source = await cycleSource(checkout.cycle, session);
  else {
    const cart = await activeCart(checkout.user, session);
    if (String(cart?._id) !== String(checkout.cart) || cart.version !== checkout.cartVersion) return "CART_CHANGED";
    source = cartSource(cart);
  }
  const reservation = await InventoryReservation.findById(checkout.inventoryReservation).session(session);
  if (reservation?.state !== "HELD" || (await blockedAllocations(reservation, session, checkout.delivery.endsAt)).length) return "ITEM_UNAVAILABLE";
  try {
    const state = await checkoutState(checkout.user, source, { addressId: checkout.addressId, slotId: checkout.slot }, config, { session, accepted: true });
    if (state.fingerprint === checkout.fingerprint) return null;
    return fingerprintOf(state.snapshot) === fingerprintOf(addressSnapshot(checkout.address)) ? "DETAILS_CHANGED" : "ADDRESS_CHANGED";
  } catch (error) {
    if (!(error instanceof AppError) || error.status >= 500) throw error;
    return endingFor[error.code] ?? "DETAILS_CHANGED";
  }
}

/** Ends an open checkout that ran out or no longer matches the shop. Returns what ended, or null. */
export async function reconcileCheckout(id, config, context) {
  const checkout = await CheckoutSession.findById(id);
  if (checkout?.status !== "HELD") return null;
  if (checkout.expiresAt <= new Date()) return expireCheckout(id, context);
  if (!await checkoutProblem(checkout, config)) return null;
  return commerceTransaction(async (session) => {
    const current = await CheckoutSession.findById(id).session(session);
    const problem = current.status === "HELD" && await checkoutProblem(current, config, session);
    return problem ? endHeld(id, "INVALIDATED", problem, context, session) : null;
  });
}

export async function ownCheckout(user, id, session = null) {
  const checkout = await CheckoutSession.findOne({ _id: id, user }).session(session);
  if (!checkout) throw new AppError(404, "CHECKOUT_NOT_FOUND", "This checkout was not found.");
  return checkout;
}

const byService = (user) => ({ actor: user, service: "checkout" });

/** The state of a checkout as it is now. Reading never extends it. */
export async function readCheckout(user, id, config) {
  await ownCheckout(user, id);
  await reconcileCheckout(id, config, byService(user));
  return sessionView(await ownCheckout(user, id), config);
}

/** The open checkout of the cart, for another tab or device. */
export async function currentCheckout(user, config) {
  const open = await CheckoutSession.findOne({ user, holder: "cart", status: "HELD" }).select("_id").lean();
  const view = open && await readCheckout(user, open._id, config);
  return view?.status === "HELD" ? view : null;
}

/** The answer when something changed since the customer looked: the current quote, and nothing reserved. */
function reviewRequired(quote) {
  const error = new AppError(409, "QUOTE_CHANGED", "Something changed since you reviewed your checkout. Check the current details and confirm them again.");
  error.current = quote;
  return error;
}

/**
 * Reserves the ingredients, one place in the slot, and one use of the coupon, and records the checkout,
 * inside the caller's transaction. Either everything is held or nothing is. The hold ends at the earliest
 * of `until`, the end of bookings for the slot, and the end of the coupon.
 */
export async function holdCheckout(session, { user, source, state, key, requestFingerprint, until, context }) {
  const { zone, slot, coupon, address } = state, id = new Types.ObjectId(), operationId = holdOperation(id);
  const expiresAt = new Date(Math.min(+until, +closesAt(slot, zone), ...(coupon ? [+coupon.expiresAt] : [])));
  const { reservation } = await reserveInventory({
    operationId, service: checkoutService, owner: user, neededUntil: slot.endsAt, expiresAt,
    selections: state.items.map(({ mealKit, configurationSku, quantity, addOns }) => ({ mealKit, sku: configurationSku, quantity, addOns })),
  }, context, session);
  const place = await holdSlot({ slot: slot._id, checkout: id, user, expiresAt }, session);
  const redemption = coupon && await holdRedemption({ coupon: coupon._id, user, operationId, amountMinor: state.pricing.discountMinor, expiresAt }, session);
  const [checkout] = await CheckoutSession.create([{
    _id: id, user, ...source.fields, holder: source.holder, items: state.items, address: state.snapshot, addressId: address._id, addressVersion: address.__v ?? 0,
    zone: zone._id, slot: slot._id, delivery: { date: slot.date, startsAt: slot.startsAt, endsAt: slot.endsAt }, pricing: state.pricing, revisions: state.revisions,
    ...(coupon && { coupon: coupon._id, couponRedemption: redemption._id }), inventoryReservation: reservation._id, slotReservation: place._id,
    idempotencyKey: key, requestFingerprint, fingerprint: state.fingerprint, expiresAt,
  }], { session });
  await recordAudit(session, { ...context, operationId }, { resourceType: "CHECKOUT", action: "CREATED", resource: id, label: "HELD" });
  return { checkout, ingredients: reservation.requirements.map(({ ingredient }) => ingredient) };
}

/**
 * The open checkout of the same source, when it may be returned or has to go first. Returns it to hand
 * back unchanged, or null after making room.
 */
export async function replaceOpenCheckout(session, { user, source, state, config }) {
  const { hold } = source;
  if (!hold) return null;
  const open = await CheckoutSession.findById(hold.id).session(session);
  // A payment that was started is never thrown away by preparing something else.
  if (open.paymentStartedAt && open.expiresAt > new Date()) {
    if (open.fingerprint === state.fingerprint) return open;
    throw new AppError(409, "PAYMENT_IN_PROGRESS", "A payment is in progress for your earlier checkout. Finish it, or cancel that checkout first.");
  }
  // Another tab prepared exactly the same. It is returned as it is, without more time.
  if (open.fingerprint === state.fingerprint && open.expiresAt > new Date() && !await checkoutProblem(open, config, session)) return open;
  await endHeld(hold.id, "INVALIDATED", "REPLACED", byService(user), session);
  return null;
}

/** Holds the cart: the ingredients, the place, and the coupon use, all in one transaction. */
export async function prepareCheckout(user, input, key, config) {
  // Nothing is held for an order that nobody could place.
  if (!paymentMethods(config).length) throw noPaymentMethod();
  const requestFingerprint = fingerprintOf([input.addressId, input.slotId, input.version, input.fingerprint]);
  await clearOverdue({ $or: [{ slot: input.slotId }, { user }] });
  const attempt = () => cartTransaction(async (session) => {
    const previous = await CheckoutSession.findOne({ user, idempotencyKey: key }).session(session);
    if (previous) {
      requireSameRequest({ fingerprint: previous.requestFingerprint }, requestFingerprint);
      return { checkout: previous, created: false };
    }
    const cart = await activeCart(user, session);
    assertCartVersion(cart, input.version);
    const source = cartSource(cart);
    const state = await checkoutState(user, source, input, config, { session });
    if (state.fingerprint !== input.fingerprint) throw reviewRequired(quoteView(cart, state, config));

    if (!paymentMethods(config, state.zone).length) throw noPaymentMethod();
    const open = await replaceOpenCheckout(session, { user, source, state, config });
    if (open) return { checkout: open, created: false };
    const held = await holdCheckout(session, { user, source, state, key, requestFingerprint, until: Date.now() + config.checkout.holdSeconds * 1000, context: byService(user) });
    return { ...held, created: true };
  });
  const { checkout, created, ingredients } = await attempt().catch((error) => {
    // Two requests with the same key, or from two tabs, arrived together. The second run finds what the first one saved.
    if (error.code === 11000 && error.keyPattern?.user) return attempt();
    throw error;
  });
  if (created) await stockChanged(ingredients);
  return { created, checkout: await sessionView(checkout, config) };
}

/** Gives everything back and keeps the cart. Repeating it changes nothing. */
export async function cancelCheckout(user, id) {
  await commerceTransaction(async (session) => {
    const checkout = await ownCheckout(user, id, session);
    if (checkout.status === "CONSUMED") throw new AppError(409, "CHECKOUT_ENDED", "This checkout already became an order. Cancel the order instead.");
    const late = checkout.expiresAt <= new Date();
    await endHeld(id, late ? "EXPIRED" : "CANCELLED", late ? "TIME_RAN_OUT" : "CUSTOMER_CANCELLED", byService(user), session);
  });
  return sessionView(await ownCheckout(user, id));
}

/* ---------- Handing a checkout over to an order ---------- */

/** A delivery with automatic payment is paid by the gateway on its own. Nobody pays it a second time here. */
export async function requireOwnPayment(checkout, session = null) {
  if (checkout.subscription && await Subscription.exists({ _id: checkout.subscription, billingMode: "AUTO_RENEWAL" }).session(session)) {
    throw new AppError(409, "AUTOMATIC_PAYMENT", "This box is paid automatically. No other payment is needed.");
  }
}

const receipt = (order, paymentStatus) => ({
  orderNumber: order.orderNumber, status: order.status, paymentMethod: order.paymentMethod, paymentStatus,
  delivery: { slot: order.delivery.slot, label: order.delivery.label, startsAt: order.delivery.startsAt, endsAt: order.delivery.endsAt, date: order.delivery.date }, pricing: order.pricing,
});

async function placedOrder(filter, session = null) {
  const order = await Order.findOne(filter).session(session);
  if (!order) return null;
  const payment = await Payment.findOne({ order: order.id }).sort({ attemptNumber: -1 }).select("status").session(session);
  return { created: false, order: receipt(order, payment?.status ?? null) };
}

/**
 * Turns a prepared checkout into an order, all in one transaction. The order takes over what the
 * checkout holds and never reserves anything itself. The browser names the checkout it means, the
 * content it accepted, and the way to pay. Products and amounts come from the checkout only.
 * One checkout gives at most one order, so repeating the request returns that order.
 */
export async function placeOrder(user, { checkoutSessionId: sessionId, paymentMethod, fingerprint }, context, config) {
  const operation = { actor: user, key: context.key, kind: "PLACE", fingerprint: fingerprintOf(["PLACE", sessionId, paymentMethod, fingerprint]), requestId: context.requestId };
  const repeated = await previousOperation(operation);
  if (repeated) return placedOrder({ _id: repeated.order, user });
  await ownCheckout(user, sessionId);
  await reconcileCheckout(sessionId, config, byService(user));
  const attempt = () => commerceTransaction(async (session) => {
    const done = await previousOperation(operation, session);
    if (done) return placedOrder({ _id: done.order, user }, session);
    const checkout = await ownCheckout(user, sessionId, session);
    if (checkout.fingerprint !== fingerprint) throw new AppError(409, "QUOTE_CHANGED", "This is not the checkout that you accepted. Review it again.");
    if (checkout.paymentStartedAt && checkout.status === "CONSUMED") throw new AppError(409, "PAYMENT_ALREADY_COMPLETED", "This checkout is already paid online. Open your orders to see it.");
    if (checkout.status === "CONSUMED") return placedOrder({ user, checkoutSession: sessionId }, session);
    if (checkout.status !== "HELD" || checkout.expiresAt <= new Date()) {
      throw new AppError(409, "CHECKOUT_ENDED", `${checkoutEndings[checkout.endReason ?? "TIME_RAN_OUT"]} Start the checkout again.`);
    }
    // Two ways of paying never run for one checkout: the online payment could still arrive.
    if (checkout.paymentStartedAt) throw new AppError(409, "PAYMENT_IN_PROGRESS", "An online payment was started for this checkout. Finish it, or cancel the checkout and start again.");
    await requireOwnPayment(checkout, session);
    const zone = await DeliveryZone.findById(checkout.zone).select("name codAvailable").session(session).lean();
    if (!paymentMethods(config, zone).some(({ id }) => id === paymentMethod)) throw noPaymentMethod();
    const problem = await checkoutProblem(checkout, config, session);
    if (problem) throw new AppError(409, "CHECKOUT_ENDED", `${checkoutEndings[problem]} Start the checkout again.`);

    const orderId = new Types.ObjectId(), by = byService(user), now = new Date();
    await commitReservation(checkout.inventoryReservation, { operationId: `order:${orderId}:commit`, order: orderId }, by, session);
    await commitSlot(checkout.slotReservation, { order: orderId }, session);
    if (checkout.couponRedemption) await confirmRedemption(holdOperation(checkout.id), { order: orderId }, session);
    const { items, address, pricing, delivery } = checkout.toObject();
    const [order] = await Order.create([{
      _id: orderId, user, ...await cycleOrderFields(checkout, session), checkoutSession: checkout._id, idempotencyKey: context.key,
      reservation: checkout.inventoryReservation, slotReservation: checkout.slotReservation,
      ...(checkout.couponRedemption && { couponRedemption: checkout.couponRedemption }),
      status: "confirmed", confirmedAt: now, paymentMethod, stockState: "reserved", items, address, pricing,
      delivery: { slot: checkout.slot, label: windowText(delivery), startsAt: delivery.startsAt, endsAt: delivery.endsAt, date: delivery.date, zone: checkout.zone, zoneName: zone?.name },
    }], { session });
    // Cash is collected at the door, so a confirmed order is not a paid one.
    const [payment] = await Payment.create([{
      order: order.id, attemptNumber: 1, provider: "cash-on-delivery", method: paymentMethod, currency: "INR", amountMinor: pricing.totalMinor, status: "pending_collection",
    }], { session });
    await recordEvent(order, { to: "confirmed", at: now, source: "checkout", actor: user, actorRole: "CUSTOMER", operationId: context.key, requestId: context.requestId }, session);
    await recordOperation({ ...operation, order: order._id }, session);
    checkout.set({ status: "CONSUMED", endedAt: now, order: orderId });
    await checkout.save({ session });
    await recordAudit(session, { ...by, operationId: holdOperation(checkout.id) }, { resourceType: "CHECKOUT", action: "CONSUMED", resource: checkout._id, label: "CONSUMED" });
    if (checkout.cycle) await confirmCycle(checkout, { order: orderId, payment: payment._id, actor: user, requestId: context.requestId }, session);
    else {
      // A change of the cart ends its checkout, so at this point the cart holds exactly what was bought.
      const cart = await activeCart(user, session);
      cart.items = [];
      cart.boxes = [];
      cart.coupon = undefined;
      await cart.save({ session });
    }
    return { created: true, order: receipt(order, "pending_collection"), reservation: checkout.inventoryReservation };
  });
  let result;
  try {
    result = await retryDuplicate(attempt);
  } catch (error) {
    if (error.code !== "RESERVATION_EXPIRED") throw error;
    await reconcileCheckout(sessionId, config, byService(user));
    const existing = await placedOrder({ user, checkoutSession: sessionId });
    if (existing) return existing;
    throw new AppError(409, "CHECKOUT_ENDED", `${checkoutEndings.TIME_RAN_OUT} Start the checkout again.`);
  }
  if (result.created) await stockChanged(await ingredientsOfReservation(result.reservation));
  return { created: result.created, order: result.order };
}
