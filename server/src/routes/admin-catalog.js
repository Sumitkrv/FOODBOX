import express, { Router } from "express";
import { validate } from "../middleware/validate.js";
import { changeStatus, getProduct, listProducts, saveProduct } from "../services/admin-products.js";
import { archiveRecord, getRecord, listRecords, reorderCategories, saveRecord } from "../services/admin-records.js";
import { catalog } from "../services/catalog.js";
import { contentTypes, removeMedia, uploadMedia } from "../services/media.js";
import { listModeration, moderateReview } from "../services/reviews.js";
import { sendData } from "../utils/response.js";
import * as schemas from "../validators/admin-catalog.js";

const forms = {
  categories: schemas.categoryForms, ingredients: schemas.ingredientForms, recipes: schemas.recipeForms, "add-ons": schemas.addOnForms,
  suppliers: schemas.supplierForms,
};

export function adminCatalogRoutes(cookies, { media, logger }, config) {
  const router = Router();
  const params = validate("params", schemas.idParams);
  // Parsed only after the role check, because these bodies may be larger than other requests.
  const json = express.json({ limit: "256kb" });
  const { maxBytes } = config.media;
  const picture = express.raw({ type: contentTypes, limit: maxBytes, inflate: false });
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId, media, logger, maxBytes });
  const body = (schema) => [cookies.csrf, json, validate("body", schema)];

  router.post("/categories/reorder", ...body(schemas.reorderBody), async (req, res) => {
    const { data } = await reorderCategories(res.locals.body.items, context(req, res));
    sendData(res, data);
  });

  for (const [name, { create, update }] of Object.entries(forms)) {
    router.get(`/${name}`, validate("query", schemas.recordListQuery), async (req, res) => {
      const { data, meta } = await listRecords(name, res.locals.query);
      sendData(res, data, meta);
    });
    router.get(`/${name}/:id`, params, async (req, res) => sendData(res, await getRecord(name, res.locals.params.id)));
    router.post(`/${name}`, ...body(create), async (req, res) => {
      sendData(res.status(201), await saveRecord(name, null, res.locals.body, context(req, res)));
    });
    router.patch(`/${name}/:id`, params, ...body(update), async (req, res) => {
      sendData(res, await saveRecord(name, res.locals.params.id, res.locals.body, context(req, res)));
    });
    router.delete(`/${name}/:id`, params, ...body(schemas.versionBody), async (req, res) => {
      sendData(res, await archiveRecord(name, res.locals.params.id, res.locals.body.version, context(req, res)));
    });
  }

  router.get("/products", validate("query", schemas.productAdminQuery), async (req, res) => {
    const { data, meta } = await listProducts(res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/products/:id", params, async (req, res) => sendData(res, await getProduct(res.locals.params.id)));
  router.get("/products/:id/preview", params, async (req, res) => sendData(res, await catalog.previewProduct(res.locals.params.id)));
  router.post("/products", ...body(schemas.productForms.create), async (req, res) => {
    sendData(res.status(201), await saveProduct(null, res.locals.body, context(req, res)));
  });
  router.patch("/products/:id", params, ...body(schemas.productForms.update), async (req, res) => {
    sendData(res, await saveProduct(res.locals.params.id, res.locals.body, context(req, res)));
  });
  for (const [method, path, status] of [["post", "/products/:id/publish", "published"], ["post", "/products/:id/unpublish", "draft"], ["delete", "/products/:id", "archived"]]) {
    router[method](path, params, ...body(schemas.versionBody), async (req, res) => {
      sendData(res, await changeStatus(res.locals.params.id, res.locals.body.version, status, context(req, res)));
    });
  }

  router.get("/media/settings", (req, res) => {
    sendData(res, { uploads: Boolean(media), provider: media?.name ?? null, maxBytes, types: contentTypes });
  });
  router.post("/media", cookies.csrf, validate("query", schemas.mediaQuery), picture, async (req, res) => {
    const { name, alt } = res.locals.query;
    sendData(res.status(201), await uploadMedia(media, { input: req.body, type: req.is(contentTypes) || req.get("content-type"), name, alt }, context(req, res)));
  });
  router.delete("/media/:id", cookies.csrf, params, async (req, res) => {
    await removeMedia(media, res.locals.params.id, context(req, res));
    sendData(res, { removed: true });
  });

  router.get("/reviews", validate("query", schemas.reviewListQuery), async (req, res) => {
    const { data, meta } = await listModeration(res.locals.query);
    sendData(res, data, meta);
  });
  router.patch("/reviews/:id", params, ...body(schemas.reviewStatusBody), async (req, res) => {
    sendData(res, await moderateReview(res.locals.params.id, res.locals.body.status, { actor: req.auth.user.id, requestId: res.locals.requestId }));
  });
  return router;
}
