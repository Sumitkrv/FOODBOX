import { Router } from "express";
import { healthController } from "../controllers/health.js";

export function healthRoutes(isDatabaseReady) {
  const router = Router();
  const controller = healthController(isDatabaseReady);
  router.get("/", controller.summary);
  router.get("/live", controller.live);
  router.get("/ready", controller.ready);
  return router;
}
