import express, { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { requireKey } from "../middleware/operation-key.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import { verifyPayment } from "../services/payment-checkout.js";
import { listPayments, listRefunds, paymentDetails, paymentSummary, refundView } from "../services/payment-reads.js";
import { reconcileNow } from "../services/payment-reconciliation.js";
import { receiveWebhook } from "../services/payment-webhooks.js";
import { requestRefund } from "../services/refunds.js";
import { ProviderError } from "../services/razorpay-provider.js";
import { AppError } from "../utils/app-error.js";
import { sendData } from "../utils/response.js";
import { noFields } from "../validators/commerce.js";
import * as schema from "../validators/payments.js";

const params = validate("params", schema.paymentParams);
const query = (validator = noFields) => validate("query", validator);
const body = (validator) => validate("body", validator);
const minute = 60_000;

/**
 * Messages from the gateway. The route takes the bytes as they are, so it is mounted before the JSON
 * parser. It has no session and no CSRF token: the signature is what proves where it comes from.
 */
export function webhookRoutes(provider, database, logger, { limitScale = 1, config } = {}) {
  const router = Router();
  router.post("/", ipRateLimit(600 * limitScale, minute), database, express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
    const result = await receiveWebhook({ rawBody: req.body, signature: req.get("X-Razorpay-Signature"), eventId: req.get("X-Razorpay-Event-Id") }, provider, logger, config);
    sendData(res, { received: true, duplicate: result.duplicate });
  });
  return router;
}

/** Mounted behind the session check. */
export function customerPaymentRoutes(cookies, config, { provider, limitScale = 1 }) {
  const router = Router();
  const limit = ipRateLimit(60 * limitScale, 15 * minute, "Too many payment confirmations in a short time. Check the status of your order in a few minutes.");
  router.post("/razorpay/verify", limit, requireRole(roles.customer), cookies.csrf, body(schema.verifyPayment), async (req, res) => {
    sendData(res, await verifyPayment(req.auth.user.id, res.locals.body, { requestId: res.locals.requestId }, config, provider));
  });
  return router;
}

/** Behind the administrator check. No route sets a payment to paid. */
export function adminPaymentRoutes(cookies, { provider }) {
  const router = Router();
  const context = (req, res) => ({ source: "reconciliation", actor: req.auth.user.id, key: res.locals.key, requestId: res.locals.requestId });
  router.get("/", query(schema.paymentsQuery), async (req, res) => {
    const { data, meta } = await listPayments(res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/summary", query(schema.summaryQuery), async (req, res) => sendData(res, await paymentSummary(res.locals.query)));
  router.get("/:id", params, query(), async (req, res) => sendData(res, await paymentDetails(res.locals.params.id, provider)));
  router.post("/:id/reconcile", cookies.csrf, params, body(noFields), requireKey, async (req, res) => {
    try {
      await reconcileNow(res.locals.params.id, provider, context(req, res));
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      throw new AppError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "The payment gateway did not answer. Nothing was changed. Try again later.");
    }
    sendData(res, await paymentDetails(res.locals.params.id, provider));
  });
  router.get("/:id/refunds", params, query(), async (req, res) => sendData(res, await listRefunds(res.locals.params.id)));
  router.post("/:id/refunds", cookies.csrf, params, body(schema.refundRequest), requireKey, async (req, res) => {
    const { refund, created } = await requestRefund(res.locals.params.id, res.locals.body, context(req, res), provider);
    sendData(res.status(created ? 201 : 200), refundView(refund));
  });
  return router;
}
