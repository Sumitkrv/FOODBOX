import { Router } from "express";
import swaggerUi from "swagger-ui-express";
import { buildOpenApi } from "../docs/openapi.js";

export function docsRoutes() {
  const router = Router();
  const document = buildOpenApi();
  router.get("/openapi.json", (req, res) => { res.json(document); });
  router.use("/docs", swaggerUi.serve, swaggerUi.setup(null, {
    customSiteTitle: "FOODBOX API", swaggerOptions: { url: "/api/openapi.json" },
  }));
  return router;
}
