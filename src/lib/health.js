import { api } from "./api-client.js";

// For diagnostics and tests. Customer pages report problems where they happen instead of in a banner.
export function getApiHealth({ signal, timeoutMs = 5000 } = {}) {
  return api("/health", { signal, timeoutMs });
}
