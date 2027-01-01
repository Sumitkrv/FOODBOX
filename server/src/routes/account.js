import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import {
  getCommunicationPreferences, getCustomerPayments, getDashboard, getPreferences, getRecommendations, updateCommunicationPreferences, updatePreferences,
} from "../services/account-dashboard.js";
import {
  cancelClosureRequest, confirmEmailChange, createDataExport, downloadDataExport, getCurrentClosure, getDataExport, reauthenticate,
  requestAccountClosure, requestEmailChange,
} from "../services/account-security.js";
import { AppError } from "../utils/app-error.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/account.js";

const body = (validator) => validate("body", validator);
const query = (validator = schema.noQuery) => validate("query", validator);
const byId = validate("params", schema.byId);
const minute = 60_000;

/** Mounted under `/api/v1/users/me` behind session auth. */
export function accountMeRoutes(cookies, config, { limitScale = 1 } = {}) {
  const router = Router();
  const limit = ipRateLimit(60 * limitScale, minute);
  const privacyLimit = ipRateLimit(15 * limitScale, 15 * minute, "Too many privacy requests. Try again in a few minutes.");

  router.get("/dashboard", limit, query(), async (req, res) => sendData(res, await getDashboard(req.auth.user, config)));
  router.get("/payments", limit, requireRole(roles.customer), query(schema.paymentsQuery), async (req, res) => {
    const { data, meta } = await getCustomerPayments(req.auth.user.id, res.locals.query);
    sendData(res, data, meta);
  });

  router.get("/preferences", query(), async (req, res) => sendData(res, await getPreferences(req.auth.user.id)));
  router.patch("/preferences", cookies.csrf, body(schema.preferencesUpdate), async (req, res) => {
    try {
      sendData(res, await updatePreferences(req.auth.user.id, res.locals.body));
    } catch (error) {
      if (error.code === "PREFERENCES_CHANGED") throw new AppError(409, "CONFLICT", error.message);
      throw error;
    }
  });
  router.get("/recommendations", query(), async (req, res) => sendData(res, await getRecommendations(req.auth.user.id)));

  router.get("/communication-preferences", query(), async (req, res) => sendData(res, await getCommunicationPreferences(req.auth.user.id)));
  router.patch("/communication-preferences", cookies.csrf, body(schema.communicationUpdate), async (req, res) => {
    try {
      sendData(res, await updateCommunicationPreferences(req.auth.user.id, res.locals.body));
    } catch (error) {
      if (error.code === "PREFERENCES_CHANGED") throw new AppError(409, "CONFLICT", error.message);
      throw error;
    }
  });

  router.post("/data-exports", privacyLimit, cookies.csrf, body(schema.noBody), async (req, res) => {
    const record = await createDataExport(req.auth, config);
    await req.securityEvent("DATA_EXPORT_REQUESTED", { user: req.auth.user.id });
    sendData(res.status(201), record);
  });
  router.get("/data-exports/:id", byId, query(), async (req, res) => sendData(res, await getDataExport(req.auth.user.id, res.locals.params.id)));
  router.get("/data-exports/:id/download", byId, query(), async (req, res) => {
    const payload = await downloadDataExport(req.auth.user.id, res.locals.params.id);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", `attachment; filename="foodbox-data-${res.locals.params.id}.json"`);
    res.json(payload);
  });

  router.get("/closure-requests/current", query(), async (req, res) => sendData(res, await getCurrentClosure(req.auth.user.id)));
  router.post("/closure-requests", privacyLimit, cookies.csrf, body(schema.closureRequest), async (req, res) => {
    const record = await requestAccountClosure(req.auth, res.locals.body, config);
    await req.securityEvent("ACCOUNT_CLOSURE_REQUESTED", { user: req.auth.user.id });
    sendData(res.status(201), record);
  });
  router.post("/closure-requests/:id/cancel", cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await cancelClosureRequest(req.auth.user.id, res.locals.params.id));
  });

  return router;
}

/** Mounted under `/api/v1/auth` for recent reauthentication and verified email changes. */
export function accountAuthRoutes(cookies, config, { passwords, mailer, limitScale = 1 }, verify) {
  const router = Router();
  const limit = ipRateLimit(15 * limitScale, 15 * minute, "Too many verification attempts. Try again in a few minutes.");

  router.post("/reauthenticate", limit, cookies.csrf, verify, body(schema.reauthenticate), async (req, res) => {
    const proof = await reauthenticate(req.auth, res.locals.body, passwords, config);
    await req.securityEvent("REAUTHENTICATED", { user: req.auth.user.id });
    sendData(res, proof);
  });
  router.post("/email-change/request", limit, cookies.csrf, verify, body(schema.emailChangeRequest), async (req, res) => {
    const result = await requestEmailChange(req.auth, res.locals.body, mailer, config);
    await req.securityEvent("EMAIL_CHANGE_REQUESTED", { user: req.auth.user.id });
    sendData(res.status(202), result);
  });
  router.post("/email-change/confirm", limit, cookies.csrf, body(schema.emailChangeConfirm), async (req, res) => {
    const updated = await confirmEmailChange(res.locals.body.token, req.auth);
    await req.securityEvent("EMAIL_CHANGED", { user: updated.id });
    cookies.clearSession(res);
    sendData(res, { message: "Your login email was updated. Sign in again with your new address." });
  });

  return router;
}
