import { Router } from "express";
import { catalogController } from "../controllers/catalog.js";
import { requireDatabase } from "../middleware/require-database.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import {
  availabilityBody, emptyQuery, pageQuery, productListQuery, quoteBody, relatedQuery, reviewPageQuery, slugParams, suggestionQuery,
} from "../validators/catalog.js";

const minute = 60_000;

export function catalogRoutes(catalog, isConnected, { limitScale = 1 } = {}) {
  const router = Router();
  const controller = catalogController(catalog);
  const database = requireDatabase(isConnected);
  const none = validate("query", emptyQuery);
  const slug = validate("params", slugParams);
  router.get("/categories", none, database, controller.listCategories);
  router.get("/products", validate("query", productListQuery), database, controller.listProducts);
  // Fixed addresses come before `/products/:slug`. The validators refuse products with these names.
  router.get("/products/suggestions", ipRateLimit(90 * limitScale, minute), validate("query", suggestionQuery), database, controller.suggestions);
  router.get("/products/collections", none, database, controller.listCollections);
  router.get("/products/:slug", slug, none, database, controller.getProduct);
  router.get("/products/:slug/related", slug, validate("query", relatedQuery), database, controller.related);
  router.get("/products/:slug/reviews", slug, validate("query", reviewPageQuery), database, controller.listReviews);
  router.get("/plans", validate("query", pageQuery), database, controller.listPlans);
  return router;
}

/** They change nothing, but follow the same rule as every other POST: an allowed origin and a CSRF token. */
export function quoteRoutes(catalog, cookies, database, { limitScale = 1 } = {}) {
  const router = Router();
  const controller = catalogController(catalog);
  router.post("/products/:slug/quote", ipRateLimit(120 * limitScale, minute), cookies.csrf, validate("params", slugParams),
    validate("body", quoteBody), database, controller.quote);
  router.post("/products/:slug/availability", ipRateLimit(120 * limitScale, minute), cookies.csrf, validate("params", slugParams),
    validate("body", availabilityBody), database, controller.availability);
  return router;
}
