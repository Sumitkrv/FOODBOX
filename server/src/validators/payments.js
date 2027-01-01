import { z } from "zod";
import { paymentStatuses } from "../utils/payment-fields.js";
import { isDay } from "../utils/india-time.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const orderNumber = z.string().regex(/^FBX-[A-F0-9]{32}$/);
const gatewayId = z.string().regex(/^[A-Za-z0-9_]{6,60}$/);
const number = (max, fallback) => z.string().regex(/^[1-9]\d{0,4}$/).transform(Number).pipe(z.number().int().max(max)).default(fallback);
const day = z.string().refine(isDay, "Enter a calendar date.");
const amount = z.number().int().min(1).max(100_000_000);
const text = (max, min = 1) => z.string().trim().min(min).max(max);

export const paymentParams = z.strictObject({ id: objectId });
// The amount is never sent. It comes from the checkout.
export const startPayment = z.strictObject({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/).describe("The `fingerprint` of the checkout that was accepted") });
export const verifyPayment = z.strictObject({
  orderNumber, razorpayOrderId: gatewayId, razorpayPaymentId: gatewayId,
  razorpaySignature: z.string().regex(/^[a-f0-9]{64}$/),
});
export const paymentsQuery = z.strictObject({
  page: number(10000, 1), limit: number(50, 20),
  q: text(160, 4).optional().describe("Order reference, or a gateway order, payment, or refund ID"),
  method: z.enum(["online", "cod"]).optional(), status: z.enum(paymentStatuses).optional(),
  from: day.optional(), to: day.optional(), attention: z.enum(["true"]).optional().describe("Only payments that need a person"),
});
export const summaryQuery = z.strictObject({ from: day.optional(), to: day.optional() });
export const refundRequest = z.strictObject({
  amountMinor: amount.min(100).describe("At least ₹1, in paise"), reason: text(300, 3),
  attemptId: objectId.optional().describe("Refunds a second charge instead of the payment of the order"),
  offlineReference: text(120, 3).optional().describe("Required for cash on delivery: the reference of the money that was returned"),
});
export const codCollection = z.strictObject({ amountMinor: amount.describe("The cash received, which must equal the order total"), reference: text(120).optional(), note: text(300).optional() });
