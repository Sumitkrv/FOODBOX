import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

export function requestLog(logger) {
  return (req, res, next) => {
    const requestId = randomUUID();
    const start = performance.now();
    res.locals.requestId = requestId;
    res.setHeader("X-Request-ID", requestId);

    res.on("finish", () => {
      logger.info({
        requestId,
        method: req.method,
        route: req.route?.path,
        statusCode: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      }, "HTTP request");
    });
    next();
  };
}
