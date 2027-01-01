import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { requireKey } from "../middleware/operation-key.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import { archivePlan, listPlanRecords, listPublicPlans, publishPlan, readPlanRecord, savePlan } from "../services/box-plans.js";
import { quoteBox } from "../services/boxes.js";
import { archiveMenu, listMenus, listWeeks, publishMenu, readMenu, readWeek, saveMenu } from "../services/menus.js";
import { ingredientForecast, listAllSubscriptions, readAnySubscription, reconcileSubscription, subscriptionSummary } from "../services/subscription-admin.js";
import {
  cancelSubscription, chooseMeals, enroll, listCycles, listSubscriptions, pauseSubscription, quoteSubscription, readSubscription, renew,
  resumeSubscription, skipCycle, subscriptionOptions, updatePreferences, verifyAuthorization,
} from "../services/subscriptions.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/subscriptions.js";

const body = (value) => validate("body", value);
const query = (value = schema.noQuery) => validate("query", value);
const byId = validate("params", schema.byId);
const byCycle = validate("params", schema.byCycle);
const minute = 60_000;
const page = (res, { data, meta }) => sendData(res, data, meta);

/** Weekly menus and box plans. Open to everybody, and it only reads published records. */
export function menuRoutes(database, config, provider, { limitScale = 1 } = {}) {
  const router = Router();
  const read = [ipRateLimit(180 * limitScale, minute), database];
  router.get("/menus/weeks", ...read, query(schema.weeksQuery), async (req, res) => sendData(res, await listWeeks(res.locals.query)));
  router.get("/menus/weeks/:id", ...read, byId, query(), async (req, res) => sendData(res, await readWeek(res.locals.params.id)));
  router.get("/box-plans", ...read, query(), async (req, res) => sendData(res, await listPublicPlans()));
  router.get("/box-plans/options", ...read, query(), (req, res) => sendData(res, subscriptionOptions(config, provider)));
  return router;
}

/** It changes nothing, but follows the same rule as every other POST: an allowed origin and a CSRF token. */
export function boxQuoteRoutes(config, cookies, database, { limitScale = 1 } = {}) {
  const router = Router();
  router.post("/boxes/quote", ipRateLimit(180 * limitScale, minute), cookies.csrf, database, body(schema.boxQuote), async (req, res) => {
    sendData(res, await quoteBox(res.locals.body, config));
  });
  return router;
}

/** Mounted behind the session check. Every read and write names the signed-in customer. */
export function subscriptionRoutes(cookies, config, { provider, limitScale = 1 }) {
  const router = Router();
  const user = (req) => req.auth.user.id;
  const context = (req, res) => ({ key: res.locals.key, requestId: res.locals.requestId });
  const quoteLimit = ipRateLimit(120 * limitScale, minute);
  const changeLimit = ipRateLimit(60 * limitScale, 15 * minute, "You made many changes in a short time. Try again in a few minutes.");
  router.use(requireRole(roles.customer));

  router.post("/quote", quoteLimit, cookies.csrf, body(schema.subscriptionQuote), async (req, res) => sendData(res, await quoteSubscription(user(req), res.locals.body, config, provider)));
  router.post("/", changeLimit, cookies.csrf, body(schema.enroll), requireKey, async (req, res) => {
    const { created, subscription } = await enroll(user(req), res.locals.body, context(req, res), config, provider);
    sendData(res.status(created ? 201 : 200), subscription);
  });
  router.get("/", query(), async (req, res) => sendData(res, await listSubscriptions(user(req), config, provider)));
  router.get("/:id", byId, query(), async (req, res) => sendData(res, await readSubscription(user(req), res.locals.params.id, config, provider)));
  router.get("/:id/cycles", byId, query(schema.pageQuery), async (req, res) => page(res, await listCycles(user(req), res.locals.params.id, res.locals.query, config)));
  router.patch("/:id/preferences", changeLimit, cookies.csrf, byId, body(schema.preferences), async (req, res) => {
    sendData(res, await updatePreferences(user(req), res.locals.params.id, res.locals.body, context(req, res), config, provider));
  });
  router.patch("/:id/cycles/:cycleId/selection", quoteLimit, cookies.csrf, byCycle, body(schema.selection), async (req, res) => {
    const { id, cycleId } = res.locals.params;
    sendData(res, await chooseMeals(user(req), id, cycleId, res.locals.body, context(req, res), config, provider));
  });
  router.post("/:id/cycles/:cycleId/renew", changeLimit, cookies.csrf, byCycle, body(schema.renew), requireKey, async (req, res) => {
    const { id, cycleId } = res.locals.params;
    const { created, checkout } = await renew(user(req), id, cycleId, res.locals.body, context(req, res), config);
    sendData(res.status(created ? 201 : 200), checkout);
  });
  router.post("/:id/cycles/:cycleId/skip", changeLimit, cookies.csrf, byCycle, body(schema.skip), requireKey, async (req, res) => {
    const { id, cycleId } = res.locals.params;
    sendData(res, await skipCycle(user(req), id, cycleId, res.locals.body, context(req, res), config, provider));
  });
  for (const [action, run, fields] of [["pause", pauseSubscription, schema.actWithReason], ["resume", resumeSubscription, schema.act], ["cancel", cancelSubscription, schema.actWithReason]]) {
    router.post(`/:id/${action}`, changeLimit, cookies.csrf, byId, body(fields), requireKey, async (req, res) => {
      sendData(res, await run(user(req), res.locals.params.id, res.locals.body, context(req, res), config, provider));
    });
  }
  router.post("/:id/verify", changeLimit, cookies.csrf, byId, body(schema.verify), async (req, res) => {
    sendData(res, await verifyAuthorization(user(req), res.locals.params.id, res.locals.body, context(req, res), config, provider));
  });
  return router;
}

/** Mounted behind the administrator check. */
export function subscriptionAdminRoutes(cookies, config, { provider }) {
  const router = Router();
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  const id = (res) => res.locals.params.id;

  const records = (path, { list, listQuery, read, save, create, update, publish, publishBody, archive }) => {
    router.get(path, query(listQuery), async (req, res) => page(res, await list(res.locals.query)));
    router.get(`${path}/:id`, byId, query(), async (req, res) => sendData(res, await read(id(res))));
    router.post(path, cookies.csrf, body(create), async (req, res) => sendData(res.status(201), await save(undefined, res.locals.body, context(req, res))));
    router.patch(`${path}/:id`, cookies.csrf, byId, body(update), async (req, res) => sendData(res, await save(id(res), res.locals.body, context(req, res))));
    router.post(`${path}/:id/publish`, cookies.csrf, byId, body(publishBody), async (req, res) => sendData(res, await publish(id(res), res.locals.body, context(req, res))));
    router.delete(`${path}/:id`, cookies.csrf, byId, body(schema.versioned), async (req, res) => sendData(res, await archive(id(res), res.locals.body, context(req, res))));
  };
  records("/weekly-menus", { list: listMenus, listQuery: schema.menuQuery, read: readMenu, save: saveMenu, create: schema.menuCreate, update: schema.menuUpdate, publish: publishMenu, publishBody: schema.menuPublish, archive: archiveMenu });
  records("/box-plans", { list: listPlanRecords, listQuery: schema.planQuery, read: readPlanRecord, save: savePlan, create: schema.planCreate, update: schema.planUpdate, publish: publishPlan, publishBody: schema.planPublish, archive: archivePlan });

  router.get("/subscriptions", query(schema.subscriptionsQuery), async (req, res) => page(res, await listAllSubscriptions(res.locals.query)));
  // Fixed addresses come before `/subscriptions/:id`.
  router.get("/subscriptions/summary", query(), async (req, res) => sendData(res, await subscriptionSummary()));
  router.get("/subscriptions/forecast", query(schema.forecastQuery), async (req, res) => sendData(res, await ingredientForecast(res.locals.query)));
  router.get("/subscriptions/:id", byId, query(), async (req, res) => sendData(res, await readAnySubscription(id(res))));
  router.post("/subscriptions/:id/reconcile", cookies.csrf, byId, async (req, res) => sendData(res, await reconcileSubscription(id(res), context(req, res), config, provider)));
  return router;
}
