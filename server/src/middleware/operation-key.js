import { AppError } from "../utils/app-error.js";

export const operationKey = /^[A-Za-z0-9_-]{16,100}$/;

/** For changes that must happen once, even when the request arrives twice. */
export function requireKey(req, res, next) {
  const key = req.get("Idempotency-Key");
  if (!operationKey.test(key ?? "")) return next(new AppError(422, "INVALID_IDEMPOTENCY_KEY", "Provide a valid operation key."));
  res.locals.key = key;
  return next();
}
