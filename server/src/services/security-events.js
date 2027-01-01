import { SecurityEvent } from "../models/index.js";
import { keyedDigest } from "../utils/auth-crypto.js";

const day = 86_400_000;
const unsuccessful = new Set(["LOGIN_FAILED", "GOOGLE_LOGIN_FAILED", "REFRESH_TOKEN_REUSED", "ACCESS_DENIED"]);

// Writes one log line and one database record. A failed write never blocks the account action itself.
export function createSecurityEvents(config, logger) {
  return async function record(type, { user, requestId, ip, detail } = {}) {
    const source = ip && config.authSecret ? keyedDigest(config.authSecret, "event-source", ip).slice(0, 16) : undefined;
    const event = { type, user: user && String(user), requestId, source, detail };
    logger[unsuccessful.has(type) ? "warn" : "info"]({ securityEvent: type, userId: event.user, requestId, source, detail }, "Security event");
    try {
      await SecurityEvent.create({ ...event, expiresAt: new Date(Date.now() + config.securityEventRetentionDays * day) });
    } catch (error) {
      logger.error({ securityEvent: type, requestId, errorType: error.name }, "The security event could not be stored");
    }
  };
}
