import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { requireKey } from "../middleware/operation-key.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import { cancelCheckout, currentCheckout, prepareCheckout, quoteCheckout, readCheckout } from "../services/checkout.js";
import { startPayment } from "../services/payment-checkout.js";
import { sendData } from "../utils/response.js";
import { noFields, params as byId } from "../validators/commerce.js";
import * as schema from "../validators/delivery.js";
import { startPayment as startPaymentBody } from "../validators/payments.js";

const body = (value) => validate("body", value);
const query = validate("query", noFields);
const params = validate("params", byId);
const minute = 60_000;

/** Mounted behind the session check. Staff accounts are refused, so nobody orders with one by accident. */
export function checkoutRoutes(cookies, config, { limitScale = 1, provider } = {}) {
  const router = Router();
  const user = (req) => req.auth.user.id;
  router.use(requireRole(roles.customer));
  router.post("/quote", cookies.csrf, body(schema.checkoutQuote), async (req, res) => sendData(res, await quoteCheckout(user(req), res.locals.body, config)));
  // Each new checkout holds stock for a while. The limit keeps one visitor from holding it again and again.
  const prepareLimit = ipRateLimit(20 * limitScale, 15 * minute, "You prepared many checkouts in a short time. Try again in a few minutes.");
  router.post("/sessions", prepareLimit, cookies.csrf, body(schema.checkoutSession), requireKey, async (req, res) => {
    const { created, checkout } = await prepareCheckout(user(req), res.locals.body, res.locals.key, config);
    sendData(res.status(created ? 201 : 200), checkout);
  });
  const payLimit = ipRateLimit(30 * limitScale, 15 * minute, "You started payments many times in a short time. Try again in a few minutes.");
  router.post("/sessions/:id/payment-attempts", payLimit, cookies.csrf, params, body(startPaymentBody), requireKey, async (req, res) => {
    const context = { key: res.locals.key, requestId: res.locals.requestId };
    sendData(res, await startPayment(user(req), res.locals.params.id, res.locals.body, context, config, provider));
  });
  router.get("/sessions/current", query, async (req, res) => sendData(res, await currentCheckout(user(req), config)));
  router.get("/sessions/:id", params, query, async (req, res) => sendData(res, await readCheckout(user(req), res.locals.params.id, config)));
  router.post("/sessions/:id/cancel", cookies.csrf, params, async (req, res) => sendData(res, await cancelCheckout(user(req), res.locals.params.id)));
  return router;
}
