import { Types } from "mongoose";
import { Order, Payment, User } from "../models/index.js";
import { openStatuses, orderTransitions, uncollected } from "../models/order-status.js";
import { dayEnd, dayStart } from "../utils/india-time.js";
import { canCancel, cancelDeadline, orderHistory, orderPayments } from "./order-lifecycle.js";
import { paymentView } from "./payment-reads.js";
import { itemView } from "./order-views.js";
import { getReservation } from "./stock-reads.js";

function deliveryView(delivery, staff) {
  if (!delivery) return undefined;
  const { slot, label, startsAt, endsAt, date, zoneName } = delivery.toObject?.() ?? delivery;
  return { slot, label, startsAt, endsAt, ...(date && { date }), ...(staff && zoneName && { zoneName }) };
}

function addressView(address) {
  const value = address.toObject?.() ?? address;
  const names = ["recipientName", "phone", "building", "line1", "line2", "locality", "landmark", "city", "state", "postalCode", "countryCode", "deliveryInstructions"];
  return Object.fromEntries(names.filter((name) => value[name]).map((name) => [name, value[name]]));
}

function orderSummary(order, payment, { staff = false } = {}) {
  const { _id, orderNumber, status, items, pricing, createdAt, confirmedAt, deliveredAt, cancelledAt, delivery, paymentMethod } = order;
  return {
    _id, orderNumber, status, items: items.map((item) => itemView(item, { staff })), pricing, createdAt,
    ...(confirmedAt && { confirmedAt }), ...(deliveredAt && { deliveredAt }), ...(cancelledAt && { cancelledAt }),
    delivery: deliveryView(delivery, staff), paymentMethod, payment: paymentView(payment),
  };
}

/** What an administrator can do with an order now. The pages offer exactly these, and the API checks each again. */
function actionsFor(order, payments) {
  const { status, stockState } = order, can = (to) => orderTransitions[status].includes(to);
  const issued = stockState === "consumed", withStock = Boolean(order.reservation);
  return [
    status === "confirmed" && "prepare",
    status === "preparing" && withStock && stockState === "reserved" && "issue",
    status === "preparing" && (issued || !withStock) && "pack",
    ["packed", "delivery_failed"].includes(status) && "dispatch",
    status === "out_for_delivery" && "deliver",
    status === "out_for_delivery" && "fail-delivery",
    status !== "fulfillment_exception" && can("fulfillment_exception") && "report-exception",
    status === "fulfillment_exception" && "resume",
    status === "fulfillment_exception" && withStock && stockState === "reserved" && order.exception?.code === "BATCH_BLOCKED" && "reallocate",
    canCancel(order, payments, "admin") && "cancel",
    status === "delivered" && payments.some(({ method, status: state }) => method === "cod" && uncollected.includes(state)) && "collect-cash",
  ].filter(Boolean);
}

export async function orderDetails(order, { payments, staff = false, config } = {}) {
  payments ??= await orderPayments(order);
  // The customer sees changes of status. The staff see every event, with its internal note.
  const history = (await orderHistory(order)).filter(({ from, to }) => staff || from !== to)
    .map(({ to, from, event, at, source, reason, note, actor }) => ({
      status: to, at, ...(reason && { reason }),
      ...(staff && { source, ...(actor && { actor }), ...(event && { event }), ...(from && { from }), ...(note && { note }) }),
    }));
  const allowed = canCancel(order, payments, staff ? "admin" : "customer", config);
  const data = {
    ...orderSummary(order, payments[0], { staff }), address: addressView(order.address), history,
    version: order.__v ?? 0, canCancel: allowed,
    ...(!staff && allowed && order.delivery && { cancelBefore: cancelDeadline(order, config) }),
    paymentDueAt: order.status === "pending_payment" ? order.paymentDueAt : undefined,
    ...(order.cancellation?.source && { cancellation: { by: order.cancellation.source, ...(order.cancellation.reason && { reason: order.cancellation.reason }) } }),
  };
  if (!staff) return data;
  const customer = await User.findById(order.user).select("name email").lean();
  const exception = order.exception?.code && order.exception.toObject();
  return {
    ...data, customer: customer && { _id: customer._id, name: customer.name, email: customer.email }, payments: payments.map(paymentView), ...(payments[0] && { paymentId: String(payments[0]._id) }),
    actions: actionsFor(order, payments), ...(order.stockState && { stockState: order.stockState }), ...(order.issuedAt && { issuedAt: order.issuedAt }),
    ...(exception && { exception }),
    // The ingredients this order needs and the batches they are set aside in or came from.
    ...(order.reservation && { ingredients: await getReservation(order.reservation) }),
  };
}

const views = { active: { $in: openStatuses }, delivered: "delivered", cancelled: "cancelled" };
const sorts = { newest: { createdAt: -1, _id: -1 }, oldest: { createdAt: 1, _id: 1 }, delivery: { "delivery.startsAt": 1, _id: 1 } };
const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What the search box can mean: an order reference, a customer's email, a phone number, or a name. */
async function searchFilter(q) {
  if (q.includes("@")) {
    const customer = await User.findOne({ email: q.toLowerCase() }).select("_id").lean();
    return { user: customer?._id ?? null };
  }
  // Without its prefix a reference needs a digit, so that a name made of the letters A to F stays a name.
  if (/^(FBX-[A-F0-9]{1,32}|(?=[A-F]*\d)[A-F0-9]{6,32})$/i.test(q) && !/^\d{10}$/.test(q)) return { orderNumber: { $regex: `^FBX-${q.toUpperCase().replace(/^FBX-/, "")}` } };
  if (/^\+?[\d\s-]{7,20}$/.test(q)) return { "address.phone": { $regex: `${escaped(q.replace(/[\s-]/g, ""))}$` } };
  const name = new RegExp(escaped(q), "i");
  const users = await User.find({ name }).select("_id").limit(100).lean();
  return { $or: [{ "address.recipientName": name }, { user: { $in: users.map(({ _id }) => _id) } }] };
}

export async function listOrders({ user, q, view, status, paymentStatus, deliveryDate, from, to, sort = "newest", page, limit }, config) {
  const created = { ...(from && { $gte: dayStart(from) }), ...(to && { $lt: dayEnd(to) }) };
  const filter = {
    ...(user && { user: new Types.ObjectId(user) }), ...(view && views[view] && { status: views[view] }), ...(status && { status }),
    ...((from || to) && { createdAt: created }),
    ...(deliveryDate && { "delivery.startsAt": { $gte: dayStart(deliveryDate), $lt: dayEnd(deliveryDate) } }),
    ...(q && await searchFilter(q)),
  };
  // Both names of cash that is still to be collected.
  const paymentFilter = uncollected.includes(paymentStatus) ? { $in: uncollected } : paymentStatus;
  const pagination = [{ $skip: (page - 1) * limit }, { $limit: limit + 1 }];
  const rows = await Order.aggregate([
    { $match: filter },
    { $sort: sorts[sort] },
    ...(!paymentStatus ? pagination : []),
    { $lookup: {
      from: Payment.collection.name, localField: "_id", foreignField: "order", as: "payment",
      pipeline: [{ $sort: { attemptNumber: -1 } }, { $limit: 1 }],
    } },
    { $set: { payment: { $first: "$payment" } } },
    ...(paymentStatus ? [{ $match: { "payment.status": paymentFilter } }, ...pagination] : []),
  ]);
  const data = rows.slice(0, limit);
  if (!user) {
    await Order.populate(data, { path: "user", select: "name email", options: { lean: true } });
  }
  return {
    data: data.map((order) => ({
      ...orderSummary(order, order.payment),
      ...(user
        ? { canCancel: canCancel(order, order.payment ? [order.payment] : [], "customer", config) }
        : { customer: order.user && { _id: order.user._id, name: order.user.name, email: order.user.email }, actions: actionsFor(order, order.payment ? [order.payment] : []) }),
    })),
    meta: { page, hasMore: rows.length > limit },
  };
}

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const amount = (minor) => money.format(minor / 100);
const label = (value) => value?.replaceAll("_", " ") ?? "Unavailable";

/** Says only what is known about the tax. Without a rate, no amount is named. */
function taxLines({ taxMode, taxMinor, includedTaxMinor }) {
  if (taxMode !== "inclusive") return [`Tax ${amount(taxMinor)}`];
  return [Number.isInteger(includedTaxMinor) ? `Includes tax of ${amount(includedTaxMinor)}` : "Prices include tax"];
}

export function receiptText(order, payment) {
  const { address, pricing, delivery } = order;
  const lines = order.items.flatMap((item) => [
    `${item.quantity} × ${item.name} (${item.servings} servings) — ${amount(item.lineAmountMinor)}`,
    ...item.addOns.map(({ name, unitAmountMinor, quantity = 1 }) => `  ${quantity > 1 ? `${quantity} × ` : ""}${name} (${amount(unitAmountMinor * quantity)} per kit)`),
  ]);
  return [
    "FOODBOX ORDER DETAILS", order.orderNumber, `Placed ${date.format(order.createdAt)} IST`,
    `Fulfillment ${label(order.status)}`, `Payment ${label(payment?.method)} · ${label(payment?.status)}`, "",
    ...lines, "", `Subtotal ${amount(pricing.subtotalMinor)}`, `Discount ${amount(pricing.discountMinor)}`,
    `Delivery ${amount(pricing.deliveryMinor)}`, ...taxLines(pricing), `Total ${amount(pricing.totalMinor)}`,
    ...(payment?.capturedMinor ? [`Paid ${amount(payment.capturedMinor)}`] : []),
    ...(payment?.refundedMinor ? [`Refunded ${amount(payment.refundedMinor)}`] : []),
    "", "Delivery address", address.recipientName, address.building, address.line1, address.line2, address.locality, address.landmark,
    `${address.city}, ${address.state} ${address.postalCode}`, address.countryCode,
    ...(delivery ? [`${date.format(delivery.startsAt)} to ${date.format(delivery.endsAt)} IST`] : []), "",
  ].filter((line) => line !== undefined && line !== null).join("\n");
}
