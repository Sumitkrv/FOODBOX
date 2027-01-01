// API helpers for the Phase 12 customer account portal.
import { privateGet, privateWrite } from "./auth-client.js";

const queryOf = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const fetchDashboard = (signal) => privateGet("/users/me/dashboard", { signal });
export const updateProfile = (body) => privateWrite("/users/me", "PATCH", body);

export const fetchCustomerPayments = (params, signal) => privateGet(`/users/me/payments${queryOf(params)}`, { signal, envelope: true });

export const fetchPreferences = (signal) => privateGet("/users/me/preferences", { signal });
export const updatePreferences = (body) => privateWrite("/users/me/preferences", "PATCH", body);
export const fetchRecommendations = (signal) => privateGet("/users/me/recommendations", { signal });

export const fetchCommunicationPreferences = (signal) => privateGet("/users/me/communication-preferences", { signal });
export const updateCommunicationPreferences = (body) => privateWrite("/users/me/communication-preferences", "PATCH", body);

export const reauthenticatePassword = (password) => privateWrite("/auth/reauthenticate", "POST", { password });
export const requestEmailChange = (newEmail) => privateWrite("/auth/email-change/request", "POST", { newEmail });
export const confirmEmailChange = (token) => privateWrite("/auth/email-change/confirm", "POST", { token });

export const createDataExport = () => privateWrite("/users/me/data-exports", "POST", {});
export const fetchDataExport = (id, signal) => privateGet(`/users/me/data-exports/${encodeURIComponent(id)}`, { signal });
export const downloadDataExport = (id) => privateGet(`/users/me/data-exports/${encodeURIComponent(id)}/download`, { download: true });

export const fetchCurrentClosure = (signal) => privateGet("/users/me/closure-requests/current", { signal });
export const requestAccountClosure = (body) => privateWrite("/users/me/closure-requests", "POST", body);
export const cancelClosureRequest = (id) => privateWrite(`/users/me/closure-requests/${encodeURIComponent(id)}/cancel`, "POST", {});

export const closureBlockerLabels = Object.freeze({
  ACTIVE_ORDERS: "Active or pending orders must be delivered or cancelled first.",
  OPEN_CHECKOUT: "An open checkout reservation must be completed or cancelled first.",
  ACTIVE_SUBSCRIPTIONS: "Active or pending subscriptions must be cancelled and confirmed first.",
  PENDING_PAYMENTS: "Outstanding COD, pending authorizations, or refunds due must be settled first.",
  OPEN_REFUNDS: "Open refund requests must finish processing first.",
});
