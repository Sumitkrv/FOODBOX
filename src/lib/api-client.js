// The one place that talks HTTP to the API. Session and CSRF handling builds on it in auth-client.js.
export const apiBaseUrl = (import.meta.env?.VITE_API_BASE_URL || "/api/v1").replace(/\/+$/, "");
// Generous default for cold starts on low-tier cloud hosts (e.g. Render Free).
const defaultTimeoutMs = 45_000;
const retryableStatuses = new Set([502, 503, 504]);
const safeMethods = new Set(["GET", "HEAD"]);
const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => {
    clearTimeout(timer);
    reject(signal.reason);
  }, { once: true });
});

export class ApiError extends Error {
  constructor(status, code, message, { details, requestId, current } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    // The present state, when a reply refuses something because it changed.
    this.current = current;
  }
}

export async function api(path, {
  body, csrf, method = "GET", signal, envelope = false, download = false, idempotencyKey, timeoutMs = defaultTimeoutMs, keepalive = false, retryDelayMs = 1200,
} = {}) {
  const canRetry = safeMethods.has(method.toUpperCase());
  const maxAttempts = canRetry ? 2 : 1;
  const binary = body instanceof Blob;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    let result;
    try {
      response = await fetch(`${apiBaseUrl}${path}`, {
        method,
        credentials: "include",
        cache: "no-store",
        keepalive,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Accept: download ? "application/pdf, text/plain, application/json" : "application/json",
          ...(body !== undefined && { "Content-Type": binary ? body.type : "application/json" }),
          ...(csrf && { "X-CSRF-Token": csrf }),
          ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
        },
        body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
      });
      if (canRetry && attempt < maxAttempts && retryableStatuses.has(response.status)) {
        await wait(retryDelayMs, signal);
        continue;
      }
      if (download && response.ok) return await response.blob();
      result = await response.json().catch((error) => {
        // An unreadable body is reported below. A cancelled or timed-out one is not a bad reply.
        if (signal?.aborted || timeout.aborted) throw error;
        return null;
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (timeout.aborted) throw new ApiError(0, "TIMEOUT", "FOODBOX is waking up or took too long to answer. Please wait a moment and try again.");
      throw new ApiError(0, "CONNECTION_ERROR", "We couldn't reach FOODBOX. Try again.");
    }
    if (!response.ok || !result?.success) {
      throw new ApiError(response.status, result?.error?.code, result?.error?.message ?? "Account services are unavailable. Try again.", {
        details: result?.error?.details, requestId: result?.requestId, current: result?.error?.current,
      });
    }
    return envelope ? result : result.data;
  }
}
