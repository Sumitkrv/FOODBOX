import { Router } from "express";
import { requireKey } from "../middleware/operation-key.js";
import { validate } from "../middleware/validate.js";
import { reallocateReservation } from "../services/reservations.js";
import { acknowledgeAlert } from "../services/stock-alerts.js";
import { adjustBatch, changeBatchStatus, receiveStock } from "../services/stock-batches.js";
import { checkStock } from "../services/stock-check.js";
import {
  getBatch, getReservation, inventorySummary, listAlerts, listBatches, listMovements, listReservations, listStock, movementActors,
} from "../services/stock-reads.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/inventory.js";

/** The caller has already checked that the user is an administrator. */
export function inventoryRoutes(cookies) {
  const router = Router();
  const params = validate("params", schema.params), none = validate("query", schema.noFields);
  const body = (value) => [cookies.csrf, validate("body", value)];
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  const id = (res) => res.locals.params.id;

  const list = (path, query, read) => router.get(path, validate("query", query), async (req, res) => {
    const { data, meta } = await read(res.locals.query);
    sendData(res, data, meta);
  });

  router.get("/summary", none, async (req, res) => sendData(res, await inventorySummary()));
  router.get("/check", none, async (req, res) => sendData(res, await checkStock()));
  router.get("/operators", none, async (req, res) => sendData(res, await movementActors()));
  list("/ingredients", schema.stockQuery, listStock);
  list("/batches", schema.batchQuery, listBatches);
  list("/movements", schema.movementQuery, listMovements);
  list("/reservations", schema.reservationQuery, listReservations);
  list("/alerts", schema.alertQuery, listAlerts);

  router.get("/batches/:id", params, async (req, res) => sendData(res, await getBatch(id(res))));
  router.post("/batches", ...body(schema.receiveBody), requireKey, async (req, res) => {
    const { id: batch, replayed } = await receiveStock({ ...res.locals.body, key: res.locals.key }, context(req, res));
    sendData(res.status(replayed ? 200 : 201), await getBatch(batch));
  });
  router.post("/batches/:id/adjust", params, ...body(schema.adjustBody), requireKey, async (req, res) => {
    await adjustBatch(id(res), { ...res.locals.body, key: res.locals.key }, context(req, res));
    sendData(res, await getBatch(id(res)));
  });
  router.post("/batches/:id/status", params, ...body(schema.statusBody), requireKey, async (req, res) => {
    await changeBatchStatus(id(res), { ...res.locals.body, key: res.locals.key }, context(req, res));
    sendData(res, await getBatch(id(res)));
  });
  router.get("/reservations/:id", params, async (req, res) => sendData(res, await getReservation(id(res))));
  router.post("/reservations/:id/reallocate", params, ...body(schema.noFields), requireKey, async (req, res) => {
    await reallocateReservation(id(res), { operationId: `admin:${res.locals.key}` }, context(req, res));
    sendData(res, await getReservation(id(res)));
  });
  router.post("/alerts/:id/acknowledge", params, ...body(schema.noFields), async (req, res) => {
    await acknowledgeAlert(id(res), context(req, res));
    sendData(res, { acknowledged: true });
  });
  return router;
}
