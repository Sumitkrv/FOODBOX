export const fulfillmentStatuses = [
  "pending_payment", "confirmed", "preparing", "packed", "out_for_delivery", "delivered", "cancelled", "delivery_failed", "fulfillment_exception",
];
export const storedStatuses = fulfillmentStatuses;

export { paymentStatuses, uncollected } from "../utils/payment-fields.js";

/**
 * Every allowed change of an order. Nothing else is possible. An online order is `pending_payment` until
 * its payment is verified. An order in `fulfillment_exception` goes back only through its resolution.
 */
export const orderTransitions = Object.freeze({
  pending_payment: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled", "fulfillment_exception"],
  preparing: ["packed", "cancelled", "fulfillment_exception"],
  packed: ["out_for_delivery", "cancelled", "fulfillment_exception"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["out_for_delivery", "cancelled"],
  fulfillment_exception: ["confirmed", "preparing", "packed", "cancelled"],
  delivered: [],
  cancelled: [],
});

/** The usual next step of an order. */
export const nextFulfillment = Object.freeze({
  pending_payment: "confirmed",
  confirmed: "preparing",
  preparing: "packed",
  packed: "out_for_delivery",
  out_for_delivery: "delivered",
});

/** The durable event that each change writes. Later phases read these for messages and reports. */
export const statusEvents = Object.freeze({
  pending_payment: "ORDER_CREATED",
  confirmed: "ORDER_CONFIRMED",
  preparing: "ORDER_PREPARING",
  packed: "ORDER_PACKED",
  out_for_delivery: "ORDER_DISPATCHED",
  delivered: "ORDER_DELIVERED",
  cancelled: "ORDER_CANCELLED",
  delivery_failed: "ORDER_DELIVERY_FAILED",
  fulfillment_exception: "ORDER_FULFILLMENT_EXCEPTION",
});
export const orderEvents = Object.freeze([...Object.values(statusEvents), "ORDER_INGREDIENTS_ISSUED", "ORDER_EXCEPTION_RESOLVED"]);

/** Orders that still need work. Their serving sizes and stock must stay available. */
export const openStatuses = ["pending_payment", "confirmed", "preparing", "packed", "out_for_delivery", "delivery_failed", "fulfillment_exception"];
