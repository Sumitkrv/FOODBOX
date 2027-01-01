import { AppError } from "../utils/app-error.js";

export function requireDatabase(isConnected) {
  return (req, res, next) => {
    if (!isConnected()) {
      return next(new AppError(503, "DATABASE_UNAVAILABLE", "The database is unavailable."));
    }
    next();
  };
}
