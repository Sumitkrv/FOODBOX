import { z } from "zod";
import { fulfillmentStatuses, paymentStatuses } from "../models/order-status.js";
import { isDay } from "../utils/india-time.js";

const version = z.number().int().nonnegative();
const reason = z.string().trim().min(1).max(300);
const number = (max, fallback) => z.string().regex(/^[1-9]\d{0,4}$/).transform(Number)
  .pipe(z.number().int().max(max)).default(fallback);
const day = z.string().refine(isDay, "Enter a calendar date.");

export const orderViews = Object.freeze(["all", "active", "delivered", "cancelled"]);
export const orderSorts = Object.freeze(["newest", "oldest", "delivery"]);
export const exceptionActions = Object.freeze(["resume", "reallocate"]);

export const orderParams = z.strictObject({ number: z.string().regex(/^FBX-[A-F0-9]{32}$/) });
export const customerOrdersQuery = z.strictObject({ page: number(10000, 1), limit: number(50, 50), view: z.enum(orderViews).optional() });
export const adminOrdersQuery = z.strictObject({
  page: number(10000, 1), limit: number(50, 20),
  status: z.enum(fulfillmentStatuses).optional(), paymentStatus: z.enum(paymentStatuses).optional(),
  q: z.string().trim().min(2).max(254).optional().describe("Order reference, customer email, phone number, or name"),
  deliveryDate: day.optional(), from: day.optional(), to: day.optional(), sort: z.enum(orderSorts).optional(),
});

// What the customer accepted. Products and amounts are never sent: the checkout has them.
export const placeOrder = z.strictObject({
  checkoutSessionId: z.string().regex(/^[a-f0-9]{24}$/),
  paymentMethod: z.enum(["cod"]),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).describe("The `fingerprint` of the checkout that was accepted"),
});
export const cancelOrder = z.strictObject({ version, reason: reason.optional() });
export const adminCancelOrder = z.strictObject({ version, reason });
const steps = fulfillmentStatuses.filter((status) => !["pending_payment", "cancelled"].includes(status));
export const transitionOrder = z.strictObject({ version, status: z.enum(steps), reason: reason.optional(), packingConfirmed: z.literal(true).optional() })
  .refine(({ status, reason: note }) => !["delivery_failed", "fulfillment_exception"].includes(status) || Boolean(note), { path: ["reason"], message: "Say what happened." })
  .refine(({ status, packingConfirmed }) => status !== "packed" || packingConfirmed, { path: ["packingConfirmed"], message: "Confirm that the box is packed." });
export const issueInventory = z.strictObject({ version });
export const resolveException = z.strictObject({ version, action: z.enum(exceptionActions), reason });
