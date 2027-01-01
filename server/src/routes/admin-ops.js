import { Router } from "express";
import { requirePermission } from "../middleware/staff-auth.js";
import { validate } from "../middleware/validate.js";
import {
  getAdminDashboard, getCollectionsAnalytics, getCustomersAnalytics, getDeliveryAnalytics, getInventoryAnalytics,
  getOperationsExceptions, getOrdersAnalytics, getProductsAnalytics, getSubscriptionsAnalytics,
} from "../services/admin-analytics.js";
import {
  createStaffMember, deactivateStaffMember, getBusinessSettings, getCustomerDetail, getOperationsHealth,
  listAuditEvents, listCustomers, listStaff, restoreCustomer, restrictCustomer, updateBusinessSettings, updateStaffPermissions,
} from "../services/admin-ops.js";
import { createAdminReport, downloadAdminReport, getAdminReport, listAdminReports } from "../services/admin-reports.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/admin-ops.js";

const body = (v) => validate("body", v);
const query = (v = schema.noQuery) => validate("query", v);
const byId = validate("params", schema.byId);

/** Mounted under `/api/v1/admin` behind `requireRole(roles.admin)` and `attachStaffContext()`. */
export function adminOpsRoutes(cookies, config, { passwords } = {}) {
  const router = Router();
  const ctx = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId, staff: req.staff });

  // Signed-in administrator's effective permission profile (server-derived; never cached publicly).
  router.get("/me", query(), (req, res) => {
    sendData(res, {
      userId: req.auth.user.id,
      profile: req.staff.profile,
      permissions: req.staff.permissions,
      active: req.staff.active,
      isBootstrapOwner: req.staff.isBootstrapOwner,
    });
  });

  // Executive dashboard, centralized analytics, and unified exception queue.
  router.get("/dashboard", requirePermission("dashboard.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getAdminDashboard(res.locals.query, config));
  });
  router.get("/analytics/orders", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getOrdersAnalytics(res.locals.query, config));
  });
  router.get("/analytics/collections", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getCollectionsAnalytics(res.locals.query, config));
  });
  router.get("/analytics/products", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getProductsAnalytics(res.locals.query, config));
  });
  router.get("/analytics/customers", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getCustomersAnalytics(res.locals.query, config));
  });
  router.get("/analytics/subscriptions", requirePermission("analytics.read"), query(), async (req, res) => {
    sendData(res, await getSubscriptionsAnalytics());
  });
  router.get("/analytics/inventory", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getInventoryAnalytics(res.locals.query));
  });
  router.get("/analytics/delivery", requirePermission("analytics.read"), query(schema.analyticsQuery), async (req, res) => {
    sendData(res, await getDeliveryAnalytics(res.locals.query, config));
  });
  router.get("/exceptions", requirePermission("dashboard.read"), query(schema.exceptionsQuery), async (req, res) => {
    sendData(res, await getOperationsExceptions(res.locals.query));
  });

  // Customer management (minimum necessary personal fields; no password hashes or tokens).
  router.get("/customers", requirePermission("customers.read"), query(schema.customersQuery), async (req, res) => {
    const { data, meta } = await listCustomers(res.locals.query);
    sendData(res, data, meta);
  });
  router.get("/customers/:id", requirePermission("customers.read"), byId, query(), async (req, res) => {
    sendData(res, await getCustomerDetail(res.locals.params.id));
  });
  router.post("/customers/:id/restrict", requirePermission("customers.manage"), cookies.csrf, byId, body(schema.customerActionBody), async (req, res) => {
    const result = await restrictCustomer(res.locals.params.id, res.locals.body, ctx(req, res));
    await req.securityEvent?.("CUSTOMER_RESTRICTED", { user: res.locals.params.id });
    sendData(res, result);
  });
  router.post("/customers/:id/restore", requirePermission("customers.manage"), cookies.csrf, byId, body(schema.customerActionBody), async (req, res) => {
    const result = await restoreCustomer(res.locals.params.id, res.locals.body, ctx(req, res));
    await req.securityEvent?.("CUSTOMER_RESTORED", { user: res.locals.params.id });
    sendData(res, result);
  });

  // Staff accounts & granular permissions (no self-escalation, last-owner protected, immediate session revocation).
  router.get("/staff", requirePermission("staff.read"), query(), async (req, res) => {
    sendData(res, await listStaff());
  });
  router.post("/staff", requirePermission("staff.manage"), cookies.csrf, body(schema.staffCreateBody), async (req, res) => {
    const recordSecurity = (type, event) => req.securityEvent?.(type, event);
    const created = await createStaffMember(res.locals.body, ctx(req, res), { passwords, recordSecurity });
    sendData(res.status(201), created);
  });
  router.patch("/staff/:id/permissions", requirePermission("staff.manage"), cookies.csrf, byId, body(schema.staffPermissionsBody), async (req, res) => {
    const updated = await updateStaffPermissions(res.locals.params.id, res.locals.body, req.auth, ctx(req, res));
    await req.securityEvent?.("STAFF_PERMISSIONS_CHANGED", { user: res.locals.params.id });
    sendData(res, updated);
  });
  router.post("/staff/:id/deactivate", requirePermission("staff.manage"), cookies.csrf, byId, body(schema.staffDeactivateBody), async (req, res) => {
    const result = await deactivateStaffMember(res.locals.params.id, res.locals.body, req.auth, ctx(req, res));
    await req.securityEvent?.("STAFF_DEACTIVATED", { user: res.locals.params.id });
    sendData(res, result);
  });

  // Private CSV reports (permission revalidated on create, read, and download; CSV formula-injection neutralized).
  router.get("/reports", requirePermission("reports.read"), query(schema.reportsQuery), async (req, res) => {
    const { data, meta } = await listAdminReports(res.locals.query, req.staff, req.auth.user.id);
    sendData(res, data, meta);
  });
  router.post("/reports", requirePermission("reports.read"), cookies.csrf, body(schema.reportCreateBody), async (req, res) => {
    const report = await createAdminReport(res.locals.body, ctx(req, res), config);
    await req.securityEvent?.("REPORT_EXPORTED", { user: req.auth.user.id, detail: report.type });
    sendData(res.status(201), report);
  });
  router.get("/reports/:id", requirePermission("reports.read"), byId, query(), async (req, res) => {
    sendData(res, await getAdminReport(res.locals.params.id, req.staff, req.auth.user.id));
  });
  router.get("/reports/:id/download", requirePermission("reports.read"), byId, query(), async (req, res) => {
    const { filename, content } = await downloadAdminReport(res.locals.params.id, req.staff, req.auth.user.id);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.attachment(filename).type("text/csv; charset=utf-8").send(content);
  });

  // Searchable read-only audit history.
  router.get("/audit", requirePermission("audit.read"), query(schema.auditQuery), async (req, res) => {
    const { data, meta } = await listAuditEvents(res.locals.query);
    sendData(res, data, meta);
  });

  // Versioned business settings (strict allowlist; no secrets or env toggles).
  router.get("/settings", requirePermission("settings.read"), query(), async (req, res) => {
    sendData(res, await getBusinessSettings(config));
  });
  router.patch("/settings", requirePermission("settings.write"), cookies.csrf, body(schema.settingsUpdateBody), async (req, res) => {
    const updated = await updateBusinessSettings(res.locals.body, ctx(req, res), config);
    await req.securityEvent?.("SETTINGS_UPDATED", { user: req.auth.user.id });
    sendData(res, updated);
  });

  // Read-only operational health overview (capability flags only, never secret keys).
  router.get("/operations/health", requirePermission("dashboard.read"), query(), async (req, res) => {
    sendData(res, await getOperationsHealth(config));
  });

  return router;
}
