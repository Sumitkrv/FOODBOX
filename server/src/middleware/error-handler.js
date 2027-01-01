import { allowedMethods } from "../docs/operations.js";
import { AppError } from "../utils/app-error.js";

const bodyErrors = {
  "entity.parse.failed": [400, "INVALID_JSON", "The request body is not valid JSON."],
  "entity.too.large": [413, "PAYLOAD_TOO_LARGE", "The request body exceeds the size limit."],
  "encoding.unsupported": [415, "UNSUPPORTED_ENCODING", "The request encoding is not supported."],
  "charset.unsupported": [415, "UNSUPPORTED_ENCODING", "The request character set is not supported."],
};

function publicError(error) {
  if (error instanceof AppError) return error;
  if (Object.hasOwn(bodyErrors, error.type)) return new AppError(...bodyErrors[error.type]);
  if (error.code === 11000 || error.name === "VersionError") {
    return new AppError(409, "CONFLICT", "The resource conflicts with an existing record or has changed.");
  }
  if (error.name === "ValidationError" || error.name === "CastError") {
    return new AppError(422, "VALIDATION_ERROR", "The resource did not pass validation.");
  }
  if (["MongoServerSelectionError", "MongoNetworkError", "MongoNetworkTimeoutError",
    "MongoOperationTimeoutError", "MongoNotConnectedError", "MongoTopologyClosedError",
    "MongooseServerSelectionError"].includes(error.name)) {
    return new AppError(503, "DATABASE_UNAVAILABLE", "The database is unavailable.", undefined, error);
  }
  return new AppError(500, "INTERNAL_ERROR", "An unexpected error occurred.", undefined, error);
}

export function notFound(req, res, next) {
  const allowed = allowedMethods(req.path);
  if (allowed.length && !allowed.includes(req.method)) {
    res.setHeader("Allow", allowed.join(", "));
    return next(new AppError(405, "METHOD_NOT_ALLOWED", "This address does not support that request method."));
  }
  next(new AppError(404, "NOT_FOUND", "The requested resource was not found."));
}

export function errorHandler(logger) {
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    const { status, code, message, details, current, cause } = publicError(error);
    if (status >= 500) {
      logger.error({ requestId: res.locals.requestId, code, errorType: (cause ?? error).name }, "Request failed");
    } else if (error.name === "ValidationError" || error.name === "CastError") {
      logger.warn({ requestId: res.locals.requestId, fields: Object.keys(error.errors ?? {}), path: error.path }, "Database input failed validation");
    }
    res.status(status).json({
      success: false,
      error: { code, message, ...(details && { details }), ...(current && { current }) },
      requestId: res.locals.requestId,
    });
  };
}
