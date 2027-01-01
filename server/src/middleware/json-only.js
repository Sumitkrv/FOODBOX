import { AppError } from "../utils/app-error.js";

// Upload routes check their own content type, after checking who is asking.
const imageUpload = /^\/(?:admin\/media|support\/tickets\/[^/]+\/attachments)\/?$/i;

// Without this, a form or text body is ignored and the request looks like it had no body.
export function jsonOnly(req, res, next) {
  const hasBody = Number(req.get("Content-Length")) > 0 || req.get("Transfer-Encoding") !== undefined;
  if (hasBody && !req.is("application/json") && !imageUpload.test(req.path)) {
    return next(new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Send the request body as application/json."));
  }
  next();
}
