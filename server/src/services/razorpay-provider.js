import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/*
 * The only code that talks to Razorpay. It follows the REST API at razorpay.com/docs: Orders, Payments,
 * Refunds, and Subscriptions, with HTTP Basic authentication. Everything else in FOODBOX sees the neutral shapes returned
 * here, so another gateway would be another file like this one.
 */

const base = "https://api.razorpay.com/v1";
export const razorpayScript = "https://checkout.razorpay.com/v1/checkout.js";

/**
 * `rejected` means the provider refused and did nothing. `unknown` means that nobody can tell whether it
 * happened, such as after a time-out: look it up before doing anything again.
 */
export class ProviderError extends Error {
  constructor(outcome, code, status) {
    super(`The payment provider call ${outcome === "rejected" ? "was refused" : "has an unknown result"}.`);
    Object.assign(this, { name: "ProviderError", outcome, code, status });
  }
}

export const hmacHex = (secret, value) => createHmac("sha256", secret).update(value).digest("hex");
const sameDigest = (expected, given) => typeof given === "string" && /^[a-f0-9]{64}$/i.test(given)
  && timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(given, "hex"));

const id = z.string().min(1).max(160);
const amount = z.number().int().nonnegative();
const orderReply = z.object({ id, amount, currency: z.string(), receipt: z.string().nullish(), status: z.string() });
const paymentReply = z.object({
  id, amount, currency: z.string(), status: z.enum(["created", "authorized", "captured", "refunded", "failed"]),
  order_id: z.string().nullish(), method: z.string().nullish(), captured: z.boolean().nullish(), amount_refunded: amount.nullish(),
  error_code: z.string().nullish(), error_reason: z.string().nullish(), created_at: z.number().nullish(),
});
const refundReply = z.object({
  id, amount, currency: z.string(), payment_id: id, status: z.enum(["pending", "processed", "failed"]), receipt: z.string().nullish(), created_at: z.number().nullish(),
});
const list = (item) => z.object({ items: z.array(item) });
const planReply = z.object({ id, period: z.string(), interval: z.number().int(), item: z.object({ amount, currency: z.string() }) });
export const subscriptionStates = ["created", "authenticated", "active", "pending", "halted", "paused", "cancelled", "completed", "expired"];
const subscriptionReply = z.object({
  id, plan_id: id, status: z.enum(subscriptionStates), charge_at: z.number().nullish(), start_at: z.number().nullish(),
  total_count: z.number().int().nullish(), paid_count: z.number().int().nullish(), short_url: z.string().max(300).nullish(),
  // Razorpay sends an empty list when there are no notes.
  notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).nullish(),
});
const invoiceReply = z.object({
  id, subscription_id: id.nullish(), order_id: id.nullish(), payment_id: id.nullish(), status: z.string(), amount, amount_paid: amount.nullish(),
  currency: z.string(), billing_start: z.number().nullish(), billing_end: z.number().nullish(),
});

const instruments = ["upi", "card", "netbanking", "wallet", "emi"];
export const instrumentOf = (method) => method ? (instruments.includes(method) ? method : "other") : undefined;
const at = (seconds) => seconds ? new Date(seconds * 1000) : undefined;

const toOrder = (order) => ({ id: order.id, amountMinor: order.amount, currency: order.currency, reference: order.receipt ?? undefined, status: order.status });

/** A payment that was captured stays captured here, also after it was refunded: refunds are followed on their own. */
export function toPayment(payment) {
  const status = payment.status === "refunded" && payment.captured ? "captured" : payment.status;
  return {
    providerPaymentId: payment.id, providerOrderId: payment.order_id ?? undefined, amountMinor: payment.amount, currency: payment.currency,
    status, instrument: instrumentOf(payment.method), errorCode: payment.error_code ?? undefined, errorReason: payment.error_reason ?? undefined,
    refundedMinor: payment.amount_refunded ?? 0, createdAt: at(payment.created_at),
  };
}

export const toRefund = (refund) => ({
  providerRefundId: refund.id, providerPaymentId: refund.payment_id, amountMinor: refund.amount, currency: refund.currency,
  status: refund.status, reference: refund.receipt ?? undefined, createdAt: at(refund.created_at),
});

export const toSubscription = (subscription) => ({
  providerSubscriptionId: subscription.id, providerPlanId: subscription.plan_id, status: subscription.status,
  chargeAt: at(subscription.charge_at), startAt: at(subscription.start_at), totalCount: subscription.total_count ?? undefined,
  paidCount: subscription.paid_count ?? undefined, shortUrl: subscription.short_url ?? undefined,
  reference: typeof subscription.notes?.foodbox_reference === "string" ? subscription.notes.foodbox_reference : undefined,
});

export const toInvoice = (invoice) => ({
  providerInvoiceId: invoice.id, providerSubscriptionId: invoice.subscription_id ?? undefined, providerOrderId: invoice.order_id ?? undefined,
  providerPaymentId: invoice.payment_id ?? undefined, status: invoice.status, amountMinor: invoice.amount, amountPaidMinor: invoice.amount_paid ?? 0,
  currency: invoice.currency, billingStart: at(invoice.billing_start), billingEnd: at(invoice.billing_end),
});

const epoch = (date) => Math.floor(+date / 1000);

export function createRazorpayProvider({ keyId, keySecret, webhookSecret, mode }, { fetch = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  const authorization = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;

  async function call(method, path, shape, { body, headers } = {}) {
    let response, data;
    try {
      response = await fetch(base + path, {
        method, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: authorization, Accept: "application/json", ...(body && { "Content-Type": "application/json" }), ...headers },
        body: body && JSON.stringify(body),
      });
      data = await response.json();
    } catch (error) {
      // An answer that never came, or that cannot be read. The request may have been carried out.
      if (!response || response.ok) throw new ProviderError("unknown", error.name === "TimeoutError" ? "TIMEOUT" : "NETWORK", response?.status);
    }
    const { status } = response;
    if (!response.ok) {
      const description = data?.error?.description ?? "";
      // These say that the same request is still running or has to wait, not that it was refused.
      const busy = [408, 409, 429].includes(status) || /in progress/i.test(description);
      throw new ProviderError(status >= 400 && status < 500 && !busy ? "rejected" : "unknown", data?.error?.code ?? `HTTP_${status}`, status);
    }
    const reply = shape.safeParse(data);
    if (!reply.success) throw new ProviderError("unknown", "UNEXPECTED_REPLY", status);
    return reply.data;
  }
  const path = (...parts) => parts.map(encodeURIComponent).join("/");

  return {
    id: "razorpay",
    mode,
    publicKey: keyId,
    scriptUrl: razorpayScript,

    async createOrder({ amountMinor, currency, reference, captureMinutes, notes }) {
      return toOrder(await call("POST", "/orders", orderReply, {
        body: {
          amount: amountMinor, currency, receipt: reference, partial_payment: false, notes,
          // Ask for automatic capture, whatever the dashboard says. Uncaptured money goes back to the customer.
          payment: { capture: "automatic", capture_options: { automatic_expiry_period: Math.max(12, captureMinutes), refund_speed: "normal" } },
        },
      }));
    },
    /** Orders that carry this receipt. Used to find an order whose creation answer was lost. */
    async findOrders(reference) {
      const reply = await call("GET", `/orders?receipt=${encodeURIComponent(reference)}&count=10`, list(orderReply));
      return reply.items.map(toOrder).filter((order) => order.reference === reference);
    },
    async orderPayments(orderId) {
      return (await call("GET", `/${path("orders", orderId, "payments")}`, list(paymentReply))).items.map(toPayment);
    },
    async fetchPayment(paymentId) {
      return toPayment(await call("GET", `/${path("payments", paymentId)}`, paymentReply));
    },
    /** The reference is both the receipt and the idempotency key, so sending it again cannot refund twice. */
    async createRefund({ providerPaymentId, amountMinor, reference }) {
      return toRefund(await call("POST", `/${path("payments", providerPaymentId, "refund")}`, refundReply, {
        body: { amount: amountMinor, speed: "normal", receipt: reference },
        headers: { "X-Refund-Idempotency": reference },
      }));
    },
    async fetchRefund(refundId) {
      return toRefund(await call("GET", `/${path("refunds", refundId)}`, refundReply));
    },
    async paymentRefunds(paymentId) {
      return (await call("GET", `/${path("payments", paymentId, "refunds")}?count=100`, list(refundReply))).items.map(toRefund);
    },

    /* ---------- Subscriptions ---------- */

    /** A billing amount and rhythm. The gateway keeps plans for ever and cannot change them. */
    async createPlan({ period, interval, amountMinor, currency, name }) {
      return (await call("POST", "/plans", planReply, { body: { period, interval, item: { name, amount: amountMinor, currency } } })).id;
    },
    /**
     * A subscription that the customer still has to authorise. The gateway takes no idempotency key here, so
     * after a lost answer it is looked up by the reference in its notes before anything is sent again.
     */
    async createSubscription({ providerPlanId, totalCount, startAt, expireBy, reference }) {
      return toSubscription(await call("POST", "/subscriptions", subscriptionReply, {
        body: {
          plan_id: providerPlanId, total_count: totalCount, quantity: 1, start_at: epoch(startAt), expire_by: epoch(expireBy),
          customer_notify: true, notes: { foodbox_reference: reference },
        },
      }));
    },
    async findSubscriptions({ providerPlanId, from, reference }) {
      const found = [];
      for (let skip = 0; skip < 500; skip += 100) {
        const reply = await call("GET", `/subscriptions?plan_id=${encodeURIComponent(providerPlanId)}&from=${epoch(from)}&count=100&skip=${skip}`, list(subscriptionReply));
        found.push(...reply.items.map(toSubscription).filter((subscription) => subscription.reference === reference));
        if (reply.items.length < 100) break;
      }
      return found;
    },
    async fetchSubscription(subscriptionId) {
      return toSubscription(await call("GET", `/${path("subscriptions", subscriptionId)}`, subscriptionReply));
    },
    async subscriptionInvoices(subscriptionId) {
      return (await call("GET", `/invoices?subscription_id=${encodeURIComponent(subscriptionId)}&count=100`, list(invoiceReply))).items.map(toInvoice);
    },
    async cancelSubscription(subscriptionId) {
      return toSubscription(await call("POST", `/${path("subscriptions", subscriptionId, "cancel")}`, subscriptionReply, { body: { cancel_at_cycle_end: false } }));
    },
    async pauseSubscription(subscriptionId) {
      return toSubscription(await call("POST", `/${path("subscriptions", subscriptionId, "pause")}`, subscriptionReply, { body: { pause_at: "now" } }));
    },
    async resumeSubscription(subscriptionId) {
      return toSubscription(await call("POST", `/${path("subscriptions", subscriptionId, "resume")}`, subscriptionReply, { body: { resume_at: "now" } }));
    },
    /** The signature after authorising a subscription: HMAC of `payment_id|subscription_id`, not the order formula. */
    verifySubscription: (subscriptionId, paymentId, signature) => sameDigest(hmacHex(keySecret, `${paymentId}|${subscriptionId}`), signature),

    /** The signature that Checkout hands to the browser: HMAC of `order_id|payment_id` with the key secret. */
    verifyCheckout: (orderId, paymentId, signature) => sameDigest(hmacHex(keySecret, `${orderId}|${paymentId}`), signature),
    canReceiveWebhooks: Boolean(webhookSecret),
    /** The signature of a webhook is made over the bytes as they arrived, with the webhook secret. */
    verifyWebhook: (rawBody, signature) => Boolean(webhookSecret) && sameDigest(hmacHex(webhookSecret, rawBody), signature),
  };
}

/** Null without keys. Payments that exist are then left as they are until the keys are back. */
export const createPaymentProvider = (config, options) => config.payments.razorpay ? createRazorpayProvider(config.payments.razorpay, options) : null;
