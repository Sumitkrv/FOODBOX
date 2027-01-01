import {
  AdminReport, AuditEvent, CashHandover, CodCollection, DeliveryAssignment, Order, Payment, Refund, StockMovement, Subscription, User,
} from "../models/index.js";
import { reportPermissions } from "../utils/admin-fields.js";
import { AppError } from "../utils/app-error.js";
import { dayEnd, dayStart } from "../utils/india-time.js";
import { pageMeta } from "./admin-records.js";
import { getOrdersAnalytics, getProductsAnalytics, resolvePeriod } from "./admin-analytics.js";
import { recordAudit } from "./audit.js";
import { ingredientForecast } from "./subscription-admin.js";

/*
 * Private CSV business report generator with strict column allowlists, report-specific permissions,
 * TTL expiry, and spreadsheet formula-injection neutralization (OWASP CSV Injection guidance).
 */

const FORMULA_RISK = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection and control characters before RFC-4180 quoting.
 * Exported for deterministic unit tests.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  let text = value instanceof Date ? value.toISOString() : String(value);
  // Strip ASCII control characters except tab, LF, CR (which we handle cleanly).
  // eslint-disable-next-line no-control-regex
  text = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  // Prefix risky leading characters (including after leading spaces) with an apostrophe so Excel/Sheets treat it as text.
  if (FORMULA_RISK.test(text) || FORMULA_RISK.test(text.trimStart())) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function buildCsv(columns, rows) {
  const header = columns.map(csvCell).join(",");
  const lines = rows.map((row) => columns.map((col) => csvCell(row[col])).join(","));
  return [header, ...lines].join("\r\n");
}

// Strict column allowlists per report type — secrets, tokens, hashes, proof codes, and precise GPS are never included.
export const reportColumns = Object.freeze({
  orders: ["orderNumber", "status", "paymentMethod", "deliveryDate", "zoneName", "totalMinor", "confirmedAt", "deliveredAt", "cancelledAt"],
  order_values: ["bucket", "orders", "acceptedValueMinor"],
  collections: ["orderNumber", "method", "status", "amountMinor", "capturedMinor", "refundedMinor", "capturedAt", "createdAt"],
  refunds: ["reference", "orderNumber", "status", "channel", "source", "amountMinor", "reason", "processedAt", "createdAt"],
  cod_collections: ["orderNumber", "amountMinor", "collectedAt", "reference", "note"],
  cash_handovers: ["handoverRef", "status", "expectedMinor", "handedOverMinor", "discrepancyMinor", "recordedAt", "reconciledAt"],
  products: ["name", "slug", "orderCount", "kitsSold", "servingsSold", "allocatedValueMinor"],
  inventory_movements: ["type", "onHandChangeMilli", "reservedChangeMilli", "reason", "wasteReason", "operationId", "createdAt"],
  ingredient_forecast: ["name", "unit", "onHandMilli", "availableMilli", "committedMilli", "reservedMilli", "plannedMilli", "shortfallMilli"],
  subscriptions: ["reference", "status", "billingMode", "frequency", "servings", "mealsPerBox", "amountMinor", "startDate", "createdAt"],
  delivery_performance: ["assignmentRef", "orderNumber", "status", "custodyState", "assignedAt", "acceptedAt", "pickedUpAt", "completedAt", "failedAt", "failureReason"],
  audit_history: ["type", "resourceType", "label", "actorName", "reason", "outcome", "fields", "createdAt"],
});

const requireReportsEnabled = (config) => {
  if (!config.admin?.reportsEnabled) {
    throw new AppError(503, "FEATURE_UNAVAILABLE", "Private business report exports are disabled in this environment.");
  }
};

function selectColumns(type, requested) {
  const allowed = reportColumns[type];
  if (!requested?.length) return [...allowed];
  const invalid = requested.filter((c) => !allowed.includes(c));
  if (invalid.length) {
    throw new AppError(422, "VALIDATION_ERROR", `Unsupported report columns: ${invalid.join(", ")}.`);
  }
  return [...new Set(requested)];
}

async function generateRows(type, { from, to }, maxRows, config) {
  const startAt = dayStart(from);
  const endAt = dayEnd(to);

  if (type === "orders") {
    const docs = await Order.find({ createdAt: { $gte: startAt, $lt: endAt } })
      .sort({ createdAt: -1 })
      .limit(maxRows + 1)
      .select("orderNumber status paymentMethod delivery.date delivery.zoneName pricing.totalMinor confirmedAt deliveredAt cancelledAt")
      .lean();
    return {
      truncated: docs.length > maxRows,
      rows: docs.slice(0, maxRows).map((o) => ({
        orderNumber: o.orderNumber, status: o.status, paymentMethod: o.paymentMethod ?? "",
        deliveryDate: o.delivery?.date ?? "", zoneName: o.delivery?.zoneName ?? "",
        totalMinor: o.pricing?.totalMinor ?? 0, confirmedAt: o.confirmedAt, deliveredAt: o.deliveredAt, cancelledAt: o.cancelledAt,
      })),
    };
  }
  if (type === "order_values") {
    const analytics = await getOrdersAnalytics({ preset: "custom", from, to, groupBy: "day" }, config);
    return { truncated: false, rows: analytics.series };
  }
  if (type === "collections") {
    const docs = await Payment.find({ createdAt: { $gte: startAt, $lt: endAt } })
      .sort({ createdAt: -1 }).limit(maxRows + 1)
      .select("order method status amountMinor capturedMinor refundedMinor capturedAt createdAt").lean();
    const orderIds = docs.map((d) => d.order);
    const map = new Map((await Order.find({ _id: { $in: orderIds } }).select("orderNumber").lean()).map((o) => [String(o._id), o.orderNumber]));
    return {
      truncated: docs.length > maxRows,
      rows: docs.slice(0, maxRows).map((p) => ({
        orderNumber: map.get(String(p.order)) ?? "", method: p.method, status: p.status,
        amountMinor: p.amountMinor, capturedMinor: p.capturedMinor, refundedMinor: p.refundedMinor,
        capturedAt: p.capturedAt, createdAt: p.createdAt,
      })),
    };
  }
  if (type === "refunds") {
    const docs = await Refund.find({ createdAt: { $gte: startAt, $lt: endAt } })
      .sort({ createdAt: -1 }).limit(maxRows + 1)
      .select("reference order status channel source amountMinor reason processedAt createdAt").lean();
    const orderIds = docs.map((d) => d.order);
    const map = new Map((await Order.find({ _id: { $in: orderIds } }).select("orderNumber").lean()).map((o) => [String(o._id), o.orderNumber]));
    return {
      truncated: docs.length > maxRows,
      rows: docs.slice(0, maxRows).map((r) => ({
        reference: r.reference, orderNumber: map.get(String(r.order)) ?? "", status: r.status,
        channel: r.channel, source: r.source, amountMinor: r.amountMinor, reason: r.reason ?? "",
        processedAt: r.processedAt, createdAt: r.createdAt,
      })),
    };
  }
  if (type === "cod_collections") {
    const docs = await CodCollection.find({ collectedAt: { $gte: startAt, $lt: endAt } })
      .sort({ collectedAt: -1 }).limit(maxRows + 1)
      .select("order amountMinor collectedAt reference note").lean();
    const map = new Map((await Order.find({ _id: { $in: docs.map((d) => d.order) } }).select("orderNumber").lean()).map((o) => [String(o._id), o.orderNumber]));
    return {
      truncated: docs.length > maxRows,
      rows: docs.slice(0, maxRows).map((c) => ({
        orderNumber: map.get(String(c.order)) ?? "", amountMinor: c.amountMinor, collectedAt: c.collectedAt,
        reference: c.reference ?? "", note: c.note ?? "",
      })),
    };
  }
  if (type === "cash_handovers") {
    const docs = await CashHandover.find({ recordedAt: { $gte: startAt, $lt: endAt } })
      .sort({ recordedAt: -1 }).limit(maxRows + 1)
      .select("handoverRef status expectedMinor handedOverMinor discrepancyMinor recordedAt reconciledAt").lean();
    return { truncated: docs.length > maxRows, rows: docs.slice(0, maxRows) };
  }
  if (type === "products") {
    const data = await getProductsAnalytics({ preset: "custom", from, to }, config);
    return { truncated: false, rows: data.products.slice(0, maxRows) };
  }
  if (type === "inventory_movements") {
    const docs = await StockMovement.find({ createdAt: { $gte: startAt, $lt: endAt } })
      .sort({ createdAt: -1 }).limit(maxRows + 1)
      .select("type onHandChangeMilli reservedChangeMilli reason wasteReason operationId createdAt").lean();
    return { truncated: docs.length > maxRows, rows: docs.slice(0, maxRows) };
  }
  if (type === "ingredient_forecast") {
    const forecast = await ingredientForecast({ from, to });
    return { truncated: forecast.truncated, rows: forecast.ingredients.slice(0, maxRows) };
  }
  if (type === "subscriptions") {
    const docs = await Subscription.find({ createdAt: { $gte: startAt, $lt: endAt } })
      .sort({ createdAt: -1 }).limit(maxRows + 1)
      .select("reference status billingMode frequency servings mealsPerBox agreement.totalMinor startDate createdAt").lean();
    return {
      truncated: docs.length > maxRows,
      rows: docs.slice(0, maxRows).map((s) => ({
        reference: s.reference, status: s.status, billingMode: s.billingMode, frequency: s.frequency,
        servings: s.servings, mealsPerBox: s.mealsPerBox, amountMinor: s.agreement?.totalMinor ?? 0,
        startDate: s.startDate, createdAt: s.createdAt,
      })),
    };
  }
  if (type === "delivery_performance") {
    const docs = await DeliveryAssignment.find({ assignedAt: { $gte: startAt, $lt: endAt } })
      .sort({ assignedAt: -1 }).limit(maxRows + 1)
      .select("assignmentRef orderNumber status custodyState assignedAt acceptedAt pickedUpAt completedAt failedAt failureReason").lean();
    return { truncated: docs.length > maxRows, rows: docs.slice(0, maxRows) };
  }
  // audit_history
  const docs = await AuditEvent.find({ createdAt: { $gte: startAt, $lt: endAt } })
    .sort({ createdAt: -1 }).limit(maxRows + 1)
    .select("type resourceType label actor reason outcome fields createdAt").lean();
  const actorIds = docs.map((d) => d.actor).filter(Boolean);
  const actors = new Map((await User.find({ _id: { $in: actorIds } }).select("name").lean()).map((u) => [String(u._id), u.name]));
  return {
    truncated: docs.length > maxRows,
    rows: docs.slice(0, maxRows).map((e) => ({
      type: e.type, resourceType: e.resourceType, label: e.label ?? "",
      actorName: e.actor ? actors.get(String(e.actor)) ?? "Staff" : "System",
      reason: e.reason ?? "", outcome: e.outcome ?? "", fields: (e.fields ?? []).join("; "), createdAt: e.createdAt,
    })),
  };
}

const reportView = (r) => ({
  id: String(r._id),
  reportRef: r.reportRef,
  type: r.type,
  format: r.format,
  status: r.expiresAt <= new Date() ? "EXPIRED" : r.status,
  requiredPermission: r.requiredPermission,
  purpose: r.purpose,
  filters: r.filters ?? {},
  columns: r.columns,
  rowCount: r.rowCount,
  truncated: r.truncated,
  sizeBytes: r.sizeBytes,
  expiresAt: r.expiresAt,
  createdAt: r.createdAt,
});

function assertReportAccess(staff, record, userId) {
  const granted = staff?.permissions ?? [];
  if (!granted.includes("reports.read") || !granted.includes(record.requiredPermission)) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to access this report.");
  }
  // Reports belong to the requester or an OWNER / audit reader with matching export permission.
  const isOwnerOrAuditor = granted.includes("staff.manage") || granted.includes("audit.read");
  if (String(record.requestedBy) !== String(userId) && !isOwnerOrAuditor) {
    throw new AppError(403, "FORBIDDEN", "You cannot download another staff member's report artifact.");
  }
}

export async function createAdminReport(input, { actor, requestId, staff }, config) {
  requireReportsEnabled(config);
  const requiredPermission = reportPermissions[input.type];
  if (!staff?.permissions?.includes(requiredPermission)) {
    throw new AppError(403, "FORBIDDEN", `Generating this report requires ${requiredPermission}.`);
  }
  const maxDays = config.admin?.analyticsMaxRangeDays ?? 366;
  resolvePeriod({ preset: "custom", from: input.from, to: input.to }, maxDays);
  const columns = selectColumns(input.type, input.columns);
  const maxRows = config.admin?.reportMaxRows ?? 10_000;
  const { rows, truncated } = await generateRows(input.type, { from: input.from, to: input.to }, maxRows, config);
  const content = buildCsv(columns, rows);
  const sizeBytes = Buffer.byteLength(content, "utf8");
  const ttlMinutes = config.admin?.reportTtlMinutes ?? 60;
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

  const report = await AdminReport.create({
    type: input.type,
    format: input.format,
    status: "READY",
    requestedBy: actor,
    requiredPermission,
    purpose: input.purpose,
    filters: { from: input.from, to: input.to },
    columns,
    rowCount: rows.length,
    truncated,
    sizeBytes,
    content,
    expiresAt,
  });

  await recordAudit(null, { actor, requestId }, {
    resourceType: "REPORT",
    action: "EXPORTED",
    resource: report._id,
    label: `${report.reportRef} (${report.type}, ${report.rowCount} rows)`,
    fields: columns,
    reason: input.purpose,
    outcome: "SUCCESS",
  });
  return reportView(report);
}

export async function listAdminReports({ type, page = 1, limit = 25 }, staff, userId) {
  const granted = staff?.permissions ?? [];
  const canViewAll = granted.includes("staff.manage") || granted.includes("audit.read");
  const filter = {
    ...(type && { type }),
    ...(canViewAll ? {} : { requestedBy: userId }),
    requiredPermission: { $in: granted },
  };
  const [rows, total] = await Promise.all([
    AdminReport.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    AdminReport.countDocuments(filter),
  ]);
  return { data: rows.map(reportView), meta: pageMeta(page, limit, total) };
}

export async function getAdminReport(id, staff, userId) {
  const record = await AdminReport.findById(id).lean();
  if (!record) throw new AppError(404, "NOT_FOUND", "This report was not found.");
  assertReportAccess(staff, record, userId);
  return reportView(record);
}

export async function downloadAdminReport(id, staff, userId) {
  const record = await AdminReport.findById(id).select("+content").lean();
  if (!record) throw new AppError(404, "NOT_FOUND", "This report was not found.");
  assertReportAccess(staff, record, userId);
  if (record.expiresAt <= new Date() || !record.content) {
    throw new AppError(409, "DOCUMENT_NOT_AVAILABLE", "This report has expired and its artifact is no longer available.");
  }
  return {
    filename: `FOODBOX-${record.reportRef}-${record.type}.csv`,
    content: record.content,
  };
}
