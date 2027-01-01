import { Coupon, DeliverySlot } from "../models/index.js";
import { redemptionOperation } from "./checkout-holds.js";
import { releaseRedemption } from "./coupons.js";
import { releaseReservation } from "./reservations.js";
import { releaseOlderBooking, releaseSlot } from "./slot-holds.js";

/*
 * Gives back what a cancelled order held. An order never counts stock, places, or coupon uses itself:
 * it owns the reservations of the checkout it came from. This joins the transaction of the cancellation.
 */

export async function releaseOrderAllocation(order, { actor, service, reason }, session) {
  // Checkout orders created before stockState was introduced also hold a slot and a coupon.
  if (order.stockState === "released" || (!order.stockState && !order.checkoutQuote)) return;
  const why = reason ?? "The order was cancelled.";
  if (order.slotReservation) {
    // A place in a window that takes no more bookings cannot be used again. It stays as history.
    const slot = await DeliverySlot.findById(order.delivery.slot).select("cutoffAt").session(session).lean();
    if (!slot || slot.cutoffAt > new Date()) await releaseSlot(order.slotReservation, { reason: why }, session);
  } else if (order.delivery?.slot) await releaseOlderBooking(order.delivery.slot, session);
  // A cancelled order gets its coupon use back. Money that was paid for it is returned separately.
  if (order.couponRedemption) await releaseRedemption(await redemptionOperation(order.couponRedemption, session), { reason: why }, session);
  else if (order.pricing.couponCode) {
    // An order from before redemption records gives its use back through its status.
    await Coupon.updateOne({ code: order.pricing.couponCode }, { $inc: { redemptionRevision: 1 } }, { session });
  }
  // Issued ingredients do not return to the shelf by themselves. Staff decide what can still be used.
  if (order.stockState === "consumed") return;
  if (order.reservation) await releaseReservation(order.reservation, { operationId: `order:${order.id}:release`, reason: why }, { actor, service }, session);
  order.stockState = "released";
}
