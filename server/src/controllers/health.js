import { AppError } from "../utils/app-error.js";
import { sendData } from "../utils/response.js";

export function healthController(isDatabaseReady) {
  return {
    live(req, res) {
      sendData(res, { status: "alive" }, undefined, "The API process is running.");
    },
    async ready(req, res) {
      if (!await isDatabaseReady()) {
        throw new AppError(503, "DATABASE_UNAVAILABLE", "The database is unavailable.");
      }
      sendData(res, { status: "ready", database: "connected" }, undefined, "The API is ready for requests.");
    },
    // A summary for people. Hosting platforms should probe /live and /ready.
    async summary(req, res) {
      const ready = await isDatabaseReady();
      sendData(res, { status: ready ? "ok" : "degraded", database: ready ? "connected" : "unavailable" }, undefined,
        ready ? "Service is operational." : "The API is running without its database.");
    },
  };
}
