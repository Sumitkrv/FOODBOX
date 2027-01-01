// API helpers for weekly menus, box plans, the box builder, subscriptions, and admin forecasting.
import { api } from "./api-client.js";
import { privateGet, privateWrite } from "./auth-client.js";
import { newKey } from "./guest-cart.js";

const queryOf = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

/* ---------- Public ---------- */

export const fetchMenuWeeks = (pincode, signal) => api(`/menus/weeks${queryOf({ pincode })}`, { signal });
export const fetchMenuWeek = (id, signal) => api(`/menus/weeks/${encodeURIComponent(id)}`, { signal });
export const fetchBoxPlans = (signal) => api("/box-plans", { signal });
export const fetchSubscriptionOptions = (signal) => api("/box-plans/options", { signal });
export const quoteBoxSelection = (body, signal) => privateWrite("/boxes/quote", "POST", body, { signal });

/* ---------- Customer subscriptions ---------- */

export const fetchSubscriptionQuote = (body, signal) => privateWrite("/subscriptions/quote", "POST", body, { signal });
export const enrollSubscription = (body, key = newKey()) => privateWrite("/subscriptions", "POST", body, { idempotencyKey: key });
export const fetchSubscriptions = (signal) => privateGet("/subscriptions", { signal });
export const fetchSubscription = (id, signal) => privateGet(`/subscriptions/${encodeURIComponent(id)}`, { signal });
export const fetchSubscriptionCycles = (id, params, signal) => privateGet(`/subscriptions/${encodeURIComponent(id)}/cycles${queryOf(params)}`, { signal, envelope: true });
export const updateSubscriptionPreferences = (id, body) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/preferences`, "PATCH", body);
export const chooseCycleMeals = (id, cycleId, body) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/cycles/${encodeURIComponent(cycleId)}/selection`, "PATCH", body);
export const renewSubscriptionCycle = (id, cycleId, body = {}, key = newKey()) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/cycles/${encodeURIComponent(cycleId)}/renew`, "POST", body, { idempotencyKey: key });
export const skipSubscriptionCycle = (id, cycleId, body, key = newKey()) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/cycles/${encodeURIComponent(cycleId)}/skip`, "POST", body, { idempotencyKey: key });
export const pauseSubscription = (id, body, key = newKey()) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/pause`, "POST", body, { idempotencyKey: key });
export const resumeSubscription = (id, body, key = newKey()) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/resume`, "POST", body, { idempotencyKey: key });
export const cancelSubscription = (id, body, key = newKey()) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/cancel`, "POST", body, { idempotencyKey: key });
export const verifySubscriptionAuthorization = (id, body) => privateWrite(`/subscriptions/${encodeURIComponent(id)}/verify`, "POST", body);

/* ---------- Admin ---------- */

export const adminListWeeklyMenus = (params, signal) => privateGet(`/admin/weekly-menus${queryOf(params)}`, { signal, envelope: true });
export const adminGetWeeklyMenu = (id, signal) => privateGet(`/admin/weekly-menus/${encodeURIComponent(id)}`, { signal });
export const adminCreateWeeklyMenu = (body) => privateWrite("/admin/weekly-menus", "POST", body);
export const adminUpdateWeeklyMenu = (id, body) => privateWrite(`/admin/weekly-menus/${encodeURIComponent(id)}`, "PATCH", body);
export const adminPublishWeeklyMenu = (id, body) => privateWrite(`/admin/weekly-menus/${encodeURIComponent(id)}/publish`, "POST", body);
export const adminArchiveWeeklyMenu = (id, version) => privateWrite(`/admin/weekly-menus/${encodeURIComponent(id)}`, "DELETE", { version });

export const adminListBoxPlans = (params, signal) => privateGet(`/admin/box-plans${queryOf(params)}`, { signal, envelope: true });
export const adminGetBoxPlan = (id, signal) => privateGet(`/admin/box-plans/${encodeURIComponent(id)}`, { signal });
export const adminCreateBoxPlan = (body) => privateWrite("/admin/box-plans", "POST", body);
export const adminUpdateBoxPlan = (id, body) => privateWrite(`/admin/box-plans/${encodeURIComponent(id)}`, "PATCH", body);
export const adminPublishBoxPlan = (id, body) => privateWrite(`/admin/box-plans/${encodeURIComponent(id)}/publish`, "POST", body);
export const adminArchiveBoxPlan = (id, version) => privateWrite(`/admin/box-plans/${encodeURIComponent(id)}`, "DELETE", { version });

export const adminListSubscriptions = (params, signal) => privateGet(`/admin/subscriptions${queryOf(params)}`, { signal, envelope: true });
export const adminGetSubscription = (id, signal) => privateGet(`/admin/subscriptions/${encodeURIComponent(id)}`, { signal });
export const adminReconcileSubscription = (id) => privateWrite(`/admin/subscriptions/${encodeURIComponent(id)}/reconcile`, "POST", {});
export const adminSubscriptionSummary = (signal) => privateGet("/admin/subscriptions/summary", { signal });
export const adminSubscriptionForecast = (params, signal) => privateGet(`/admin/subscriptions/forecast${queryOf(params)}`, { signal });
