import cors from "cors";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { AppError } from "../utils/app-error.js";

export function securityHeaders(config) {
  return helmet({
    strictTransportSecurity: config.environment === "production" ? undefined : false,
  });
}

export function browserCors(allowedOrigins) {
  const permitted = new Set(allowedOrigins);
  return cors({
    origin(origin, callback) {
      if (!origin) return callback(null, false);
      if (permitted.has(origin)) return callback(null, true);
      callback(new AppError(403, "ORIGIN_FORBIDDEN", "The browser origin is not allowed."));
    },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Accept", "Content-Type", "X-CSRF-Token", "Idempotency-Key"],
    exposedHeaders: ["X-Request-ID"],
  });
}

// Counts per client address in this process. Several API copies need a shared store or an edge limit.
export function ipRateLimit(limit, windowMs, message = "Too many attempts. Try again later.", { onLimit, ...options } = {}) {
  return rateLimit({
    limit,
    windowMs,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...options,
    async handler(req, res, next) {
      if (req.rateLimit.used === req.rateLimit.limit + 1) await onLimit?.(req);
      next(new AppError(429, "RATE_LIMITED", message));
    },
  });
}

export function apiRateLimit(config) {
  return ipRateLimit(config.rateLimitMax, config.rateLimitWindowMs, "Too many requests. Try again later.");
}
