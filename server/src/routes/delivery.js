import { Router } from "express";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { changeAddress, listAddresses, readAddress } from "../services/addresses.js";
import { generateSlots, getSlot, getZone, listSlots, listZones, saveSlot, saveZone } from "../services/admin-delivery.js";
import { deliveryOptions, serviceability } from "../services/delivery.js";
import { sendData } from "../utils/response.js";
import { noFields, params as byId } from "../validators/commerce.js";
import * as schema from "../validators/delivery.js";

const body = (value) => validate("body", value);
const query = (value = noFields) => validate("query", value);
const params = validate("params", byId);
const minute = 60_000;

/** Where and when FOODBOX delivers. Open to everybody, and it only reads. */
export function deliveryRoutes(config, database, { limitScale = 1 } = {}) {
  const router = Router();
  router.use(ipRateLimit(90 * limitScale, minute, "Too many delivery checks. Try again in a minute."), database);
  router.get("/serviceability", query(schema.pinQuery), async (req, res) => sendData(res, await serviceability(res.locals.query.pincode, config)));
  router.get("/slots", query(schema.slotQuery), async (req, res) => sendData(res, await deliveryOptions(res.locals.query, config)));
  return router;
}

/** Mounted behind the session check. Every read and write names the signed-in customer. */
export function addressRoutes(cookies) {
  const router = Router();
  const user = (req) => req.auth.user.id;
  router.get("/", query(), async (req, res) => sendData(res, await listAddresses(user(req))));
  router.get("/:id", params, query(), async (req, res) => sendData(res, await readAddress(user(req), res.locals.params.id)));
  router.post("/", cookies.csrf, body(schema.addressCreate), async (req, res) => {
    sendData(res.status(201), await changeAddress(user(req), { input: res.locals.body, action: "save" }));
  });
  router.patch("/:id", cookies.csrf, params, body(schema.addressUpdate), async (req, res) => {
    const { version, ...input } = res.locals.body;
    sendData(res, await changeAddress(user(req), { id: res.locals.params.id, version, input, action: "save" }));
  });
  router.put("/:id/default", cookies.csrf, params, async (req, res) => {
    sendData(res, await changeAddress(user(req), { id: res.locals.params.id, action: "default" }));
  });
  router.delete("/:id", cookies.csrf, params, async (req, res) => {
    await changeAddress(user(req), { id: res.locals.params.id, action: "remove" });
    sendData(res, { removed: true });
  });
  return router;
}

/** Mounted behind the administrator check. */
export function deliveryAdminRoutes(cookies) {
  const router = Router();
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  const records = (path, { list, get, save, listQuery, create, update }) => {
    router.get(path, query(listQuery), async (req, res) => {
      const { data, meta } = await list(res.locals.query);
      sendData(res, data, meta);
    });
    router.get(`${path}/:id`, params, query(), async (req, res) => sendData(res, await get(res.locals.params.id)));
    router.post(path, cookies.csrf, body(create), async (req, res) => sendData(res.status(201), await save(null, res.locals.body, context(req, res))));
    router.patch(`${path}/:id`, cookies.csrf, params, body(update), async (req, res) => sendData(res, await save(res.locals.params.id, res.locals.body, context(req, res))));
    router.delete(`${path}/:id`, cookies.csrf, params, body(schema.versionedArchive), async (req, res) => {
      sendData(res, await save(res.locals.params.id, { ...res.locals.body, state: "archived" }, context(req, res)));
    });
  };
  records("/delivery-zones", { list: listZones, get: getZone, save: saveZone, listQuery: schema.zoneQuery, create: schema.zoneCreate, update: schema.zoneUpdate });
  router.post("/delivery-slots/generate", cookies.csrf, body(schema.slotGenerate), async (req, res) => sendData(res, await generateSlots(res.locals.body, context(req, res))));
  records("/delivery-slots", { list: listSlots, get: getSlot, save: saveSlot, listQuery: schema.slotListQuery, create: schema.slotCreate, update: schema.slotUpdate });
  return router;
}
