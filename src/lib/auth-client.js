import { ApiError, api } from "./api-client.js";

export { ApiError };

const listeners = new Set();
let refreshInFlight;
let localSessionWork = Promise.resolve();
let authRevision = 0;

export function onSessionLost(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function sessionWork(task) {
  if (globalThis.navigator?.locks) return navigator.locks.request("foodbox-session", task);
  const next = localSessionWork.then(task);
  localSessionWork = next.catch(() => {});
  return next;
}

export function publicGet(path, signal) {
  return api(path, { signal, envelope: true });
}

async function post(path, body, method = "POST", options = {}) {
  async function submit() {
    const { csrfToken } = await api("/auth/csrf", { signal: options.signal });
    return api(path, { ...options, method, body, csrf: csrfToken });
  }
  try {
    return await submit();
  } catch (error) {
    if (error.code !== "INVALID_CSRF") throw error;
    return submit();
  }
}

async function restoreOrRotate() {
  try {
    return await api("/auth/me");
  } catch (error) {
    if (error.code !== "AUTH_REQUIRED") throw error;
  }
  try {
    // The old token stops working at once. If the visitor leaves the page now, `keepalive` still lets
    // the browser receive the new one. Otherwise the next page would be signed out.
    return await post("/auth/refresh", undefined, "POST", { keepalive: true });
  } catch (error) {
    if (error.code !== "SESSION_ROTATED") throw error;
  }
  // Another tab, or the page before this one, renewed the session a moment ago. Its cookies are shared.
  for (const wait of [300, 700, 1500]) {
    await new Promise((resolve) => { setTimeout(resolve, wait); });
    try {
      return await api("/auth/me");
    } catch (error) {
      if (error.code !== "AUTH_REQUIRED" || wait === 1500) throw error;
    }
  }
}

function recoverSession() {
  refreshInFlight ??= sessionWork(restoreOrRotate).finally(() => { refreshInFlight = undefined; });
  return refreshInFlight;
}

export async function privateGet(path, { signal, envelope, download } = {}) {
  const revision = authRevision;
  try {
    return await api(path, { signal, envelope, download });
  } catch (error) {
    if (error.code !== "AUTH_REQUIRED") throw error;
  }
  try {
    await recoverSession();
    return await api(path, { signal, envelope, download });
  } catch (error) {
    if (error.status === 401 && revision === authRevision) listeners.forEach((notify) => notify());
    throw error;
  }
}

// Repeating a change is safe here: AUTH_REQUIRED means the API refused the request before doing anything.
// Options: `idempotencyKey`, `signal`, and `timeoutMs`.
export async function privateWrite(path, method, body, options) {
  try {
    return await post(path, body, method, options);
  } catch (error) {
    if (error.code !== "AUTH_REQUIRED") throw error;
  }
  try {
    await recoverSession();
    return await post(path, body, method, options);
  } catch (error) {
    if (error.status === 401) listeners.forEach((notify) => notify());
    throw error;
  }
}

async function sessionChange(action) {
  const result = await action();
  authRevision += 1;
  return result;
}

function protectedPost(path, body) {
  return sessionWork(async () => {
    try {
      return await sessionChange(() => post(path, body));
    } catch (error) {
      if (error.code !== "AUTH_REQUIRED") throw error;
    }
    try {
      await restoreOrRotate();
      return await sessionChange(() => post(path, body));
    } catch (error) {
      if (["AUTH_REQUIRED", "SESSION_REVOKED"].includes(error.code)) listeners.forEach((notify) => notify());
      throw error;
    }
  });
}

export const authClient = {
  read: () => privateGet("/auth/me"),
  login: (data) => sessionWork(() => sessionChange(() => post("/auth/login", data))),
  register: (data) => post("/auth/register", data),
  verifyEmail: (data) => post("/auth/verify-email", data),
  resendVerification: (data) => post("/auth/resend-verification", data),
  forgotPassword: (data) => post("/auth/forgot-password", data),
  resetPassword: (data) => post("/auth/reset-password", data),
  changePassword: (data) => protectedPost("/auth/change-password", data),
  logout: () => sessionWork(() => sessionChange(() => post("/auth/logout"))),
  logoutAll: () => protectedPost("/auth/logout-all"),
  options: () => api("/auth/options"),
  updateProfile: (data) => privateWrite("/users/me", "PATCH", data),
  revokeSession: (id) => privateWrite(`/auth/sessions/${id}`, "DELETE"),
  linkGoogle: () => privateWrite("/auth/google/link", "POST"),
};
