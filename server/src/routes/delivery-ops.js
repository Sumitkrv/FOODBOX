import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import {
  acceptAssignment, agentCollectCod, completeAssignment, declineAssignment, failAssignment, getOwnAgentProfile, getOwnAssignment,
  listOwnAssignments, pickupAssignment, recordLocationSample, startTracking, stopTracking, updateOwnAgentProfile,
} from "../services/delivery-agent.js";
import {
  assignDelivery, createDeliveryAgent, getDispatchBoard, listDeliveryAgents, reassignDelivery, resolveDeliveryException, updateDeliveryAgent,
} from "../services/delivery-dispatch.js";
import {
  getAgentCashLedger, getOrderTracking, issueDeliveryCode, listCashHandovers, reconcileCashHandover, recordCashHandover,
} from "../services/delivery-tracking.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/delivery-ops.js";
import { orderParams } from "../validators/orders.js";

const body = (v) => validate("body", v);
const query = (v = schema.noQuery) => validate("query", v);
const byId = validate("params", schema.byId);
const minute = 60_000;

/** Mounted at `/api/v1/delivery-agent` behind session auth. */
export function deliveryAgentRoutes(cookies, config, { limitScale = 1 } = {}) {
  const router = Router();
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  const trackLimit = ipRateLimit(60 * limitScale, minute);
  router.use(requireRole(roles.deliveryAgent));

  router.get("/me", query(), async (req, res) => sendData(res, await getOwnAgentProfile(req.auth.user.id)));
  router.patch("/me", cookies.csrf, body(schema.agentSelfUpdate), async (req, res) => sendData(res, await updateOwnAgentProfile(req.auth.user.id, res.locals.body)));
  router.get("/assignments", query(schema.assignmentsQuery), async (req, res) => {
    const { data, meta } = await listOwnAssignments(req.auth.user.id, res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/assignments/:id", byId, query(), async (req, res) => sendData(res, await getOwnAssignment(req.auth.user.id, res.locals.params.id, config)));
  router.post("/assignments/:id/accept", cookies.csrf, byId, body(schema.versioned), async (req, res) => {
    sendData(res, await acceptAssignment(req.auth.user.id, res.locals.params.id, res.locals.body.version, context(req, res)));
  });
  router.post("/assignments/:id/decline", cookies.csrf, byId, body(schema.declineBody), async (req, res) => {
    sendData(res, await declineAssignment(req.auth.user.id, res.locals.params.id, res.locals.body, context(req, res)));
  });
  router.post("/assignments/:id/pickup", cookies.csrf, byId, body(schema.pickupBody), async (req, res) => {
    sendData(res, await pickupAssignment(req.auth.user.id, res.locals.params.id, res.locals.body, context(req, res)));
  });
  router.post("/assignments/:id/tracking/start", cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await startTracking(req.auth.user.id, res.locals.params.id, config));
  });
  router.post("/assignments/:id/tracking/location", trackLimit, cookies.csrf, byId, body(schema.locationSample), async (req, res) => {
    sendData(res, await recordLocationSample(req.auth.user.id, res.locals.params.id, res.locals.body, config));
  });
  router.post("/assignments/:id/tracking/stop", cookies.csrf, byId, body(schema.noBody), async (req, res) => {
    sendData(res, await stopTracking(req.auth.user.id, res.locals.params.id));
  });
  router.post("/assignments/:id/complete", cookies.csrf, byId, body(schema.completeBody), async (req, res) => {
    sendData(res, await completeAssignment(req.auth.user.id, res.locals.params.id, res.locals.body, context(req, res), config));
  });
  router.post("/assignments/:id/fail", cookies.csrf, byId, body(schema.failBody), async (req, res) => {
    sendData(res, await failAssignment(req.auth.user.id, res.locals.params.id, res.locals.body, context(req, res)));
  });
  router.post("/assignments/:id/cod-collection", cookies.csrf, byId, body(schema.codCollectBody), async (req, res) => {
    sendData(res, await agentCollectCod(req.auth.user.id, res.locals.params.id, res.locals.body, context(req, res), config));
  });
  router.get("/cash-ledger", query(), async (req, res) => sendData(res, await getAgentCashLedger(req.auth.user.id)));
  return router;
}

/** Mounted under `/api/v1/orders` for customer-owned delivery tracking & proof codes. */
export function orderTrackingRoutes(cookies, config) {
  const router = Router();
  const byOrder = validate("params", orderParams);
  router.get("/:number/tracking", byOrder, query(), async (req, res) => {
    sendData(res, await getOrderTracking(req.auth.user.id, res.locals.params.number, config));
  });
  router.post("/:number/delivery-code", cookies.csrf, byOrder, body(schema.noBody), async (req, res) => {
    sendData(res.status(201), await issueDeliveryCode(req.auth.user.id, res.locals.params.number, config));
  });
  return router;
}

/** Mounted under `/api/v1/admin` behind ADMIN role check. */
export function dispatchAdminRoutes(cookies) {
  const router = Router();
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  const byOrder = validate("params", orderParams);

  router.get("/delivery-agents", query(), async (req, res) => sendData(res, await listDeliveryAgents()));
  router.post("/delivery-agents", cookies.csrf, body(schema.adminAgentCreate), async (req, res) => {
    sendData(res.status(201), await createDeliveryAgent(res.locals.body, context(req, res)));
  });
  router.patch("/delivery-agents/:id", cookies.csrf, byId, body(schema.adminAgentUpdate), async (req, res) => {
    sendData(res, await updateDeliveryAgent(res.locals.params.id, res.locals.body, context(req, res)));
  });

  router.get("/dispatch", query(schema.dispatchQuery), async (req, res) => sendData(res, await getDispatchBoard(res.locals.query)));
  router.post("/orders/:number/assign-delivery", cookies.csrf, byOrder, body(schema.assignBody), async (req, res) => {
    sendData(res.status(201), await assignDelivery(res.locals.params.number, res.locals.body.agentId, context(req, res)));
  });
  router.post("/orders/:number/reassign-delivery", cookies.csrf, byOrder, body(schema.reassignBody), async (req, res) => {
    sendData(res, await reassignDelivery(res.locals.params.number, res.locals.body, context(req, res)));
  });
  router.post("/orders/:number/resolve-delivery-exception", cookies.csrf, byOrder, body(schema.resolveExceptionBody), async (req, res) => {
    sendData(res, await resolveDeliveryException(res.locals.params.number, res.locals.body, context(req, res)));
  });

  router.get("/cash-handovers", query(schema.handoverQuery), async (req, res) => {
    const { data, meta } = await listCashHandovers(res.locals.query);
    sendData(res, data, meta);
  });
  router.post("/cash-handovers", cookies.csrf, body(schema.handoverCreate), async (req, res) => {
    sendData(res.status(201), await recordCashHandover(res.locals.body, context(req, res)));
  });
  router.post("/cash-handovers/:id/reconcile", cookies.csrf, byId, body(schema.handoverReconcile), async (req, res) => {
    sendData(res, await reconcileCashHandover(res.locals.params.id, res.locals.body, context(req, res)));
  });
  return router;
}
