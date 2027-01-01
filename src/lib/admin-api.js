import { privateGet, privateWrite } from "./auth-client.js";

function qs(params = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  const text = sp.toString();
  return text ? `?${text}` : "";
}

export const fetchAdminMe = (signal) => privateGet("/admin/me", { signal });
export const fetchAdminDashboard = (params, signal) => privateGet(`/admin/dashboard${qs(params)}`, { signal });
export const fetchAnalyticsTab = (tab, params, signal) => privateGet(`/admin/analytics/${tab}${qs(params)}`, { signal });
export const fetchExceptions = (params, signal) => privateGet(`/admin/exceptions${qs(params)}`, { signal });
export const fetchOperationsHealth = (signal) => privateGet("/admin/operations/health", { signal });

export const fetchCustomers = (params, signal) => privateGet(`/admin/customers${qs(params)}`, { signal, envelope: true });
export const fetchCustomerDetail = (id, signal) => privateGet(`/admin/customers/${id}`, { signal });
export const restrictCustomer = (id, reason) => privateWrite(`/admin/customers/${id}/restrict`, "POST", { reason });
export const restoreCustomer = (id, reason) => privateWrite(`/admin/customers/${id}/restore`, "POST", { reason });

export const fetchStaff = (signal) => privateGet("/admin/staff", { signal });
export const createStaff = (body) => privateWrite("/admin/staff", "POST", body);
export const updateStaffPermissions = (id, body) => privateWrite(`/admin/staff/${id}/permissions`, "PATCH", body);
export const deactivateStaff = (id, body) => privateWrite(`/admin/staff/${id}/deactivate`, "POST", body);
export const reauthPassword = (password) => privateWrite("/auth/reauthenticate", "POST", { password });

export const fetchReports = (params, signal) => privateGet(`/admin/reports${qs(params)}`, { signal, envelope: true });
export const createReport = (body) => privateWrite("/admin/reports", "POST", body);
export const downloadReportBlob = (id) => privateGet(`/admin/reports/${id}/download`, { download: true });

export const fetchAuditEvents = (params, signal) => privateGet(`/admin/audit${qs(params)}`, { signal, envelope: true });
export const fetchBusinessSettings = (signal) => privateGet("/admin/settings", { signal });
export const updateBusinessSettings = (body) => privateWrite("/admin/settings", "PATCH", body);
