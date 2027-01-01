import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { parseEnv } from "../src/config/env.js";
import { effectivePermissions } from "../src/middleware/staff-auth.js";
import { AdminReport, BusinessSettingsHistory, CustomerRestriction, StaffProfile } from "../src/models/index.js";
import { computeCollectionTotals, percentChange, resolvePeriod, safeRatio } from "../src/services/admin-analytics.js";
import { assertDelegationAllowed } from "../src/services/admin-ops.js";
import { buildCsv, csvCell } from "../src/services/admin-reports.js";
import { adminPermissions, profilePermissions, reportPermissions, reportTypes, staffProfiles } from "../src/utils/admin-fields.js";
import { analyticsQuery, reportCreateBody, settingsUpdateBody } from "../src/validators/admin-ops.js";

test("Phase 14 environment settings default safely to off with bounded limits", () => {
  const config = parseEnv({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  assert.deepEqual(config.admin, {
    reportsEnabled: false,
    analyticsMaxRangeDays: 366,
    reportMaxRows: 10_000,
    reportTtlMinutes: 60,
  });
  assert.throws(() => parseEnv({ NODE_ENV: "test", ADMIN_ANALYTICS_MAX_RANGE_DAYS: "999" }));
  assert.throws(() => parseEnv({ NODE_ENV: "test", ADMIN_REPORT_MAX_ROWS: "10" }));
  assert.throws(() => parseEnv({ NODE_ENV: "test", ADMIN_REPORT_TTL_MINUTES: "2" }));
});

test("granular staff permissions enforce deny-by-default once initialized and block unauthorized delegation", () => {
  // Before any StaffProfile exists, legacy bootstrapped ADMIN keeps OWNER compatibility.
  const bootstrap = effectivePermissions(null, false);
  assert.equal(bootstrap.active, true);
  assert.equal(bootstrap.profile, "OWNER");
  assert.equal(bootstrap.isBootstrapOwner, true);
  assert.equal(bootstrap.permissions.length, adminPermissions.length);

  // Once any StaffProfile exists, an ADMIN without a profile is denied by default.
  const unassigned = effectivePermissions(null, true);
  assert.equal(unassigned.active, false);
  assert.deepEqual(unassigned.permissions, []);

  // Inactive StaffProfile is always denied regardless of stored profile.
  const deactivated = effectivePermissions({ profile: "OWNER", active: false, permissions: [] }, true);
  assert.equal(deactivated.active, false);
  assert.deepEqual(deactivated.permissions, []);

  // Predefined profiles separate read and mutation permissions properly.
  assert.ok(!profilePermissions.READ_ONLY_ANALYST.includes("refunds.create"));
  assert.ok(!profilePermissions.READ_ONLY_ANALYST.includes("staff.manage"));
  assert.ok(!profilePermissions.READ_ONLY_ANALYST.includes("reports.export.finance"));
  assert.ok(!profilePermissions.OPERATIONS_MANAGER.includes("refunds.create"));
  assert.ok(!profilePermissions.OPERATIONS_MANAGER.includes("staff.manage"));
  assert.ok(!profilePermissions.FINANCE_MANAGER.includes("staff.manage"));
  assert.ok(profilePermissions.FINANCE_MANAGER.includes("refunds.create"));
  assert.ok(profilePermissions.FINANCE_MANAGER.includes("reports.export.finance"));

  // Every staff profile and report type is mapped.
  for (const profile of staffProfiles) assert.ok(profilePermissions[profile]);
  for (const type of reportTypes) assert.ok(adminPermissions.includes(reportPermissions[type]));

  // Delegation guard prevents granting permissions not held by the caller.
  assert.throws(() => assertDelegationAllowed(profilePermissions.FINANCE_MANAGER, ["staff.manage"]), /cannot grant permissions/i);
  assert.doesNotThrow(() => assertDelegationAllowed(profilePermissions.OWNER, profilePermissions.FINANCE_MANAGER));
});

test("analytics period resolution uses Asia/Kolkata boundaries and handles zero denominators and negative nets", () => {
  const now = new Date("2026-12-31T10:00:00.000Z"); // 15:30 IST on 2026-12-31
  const period = resolvePeriod({ preset: "7d" }, 366, now);
  assert.equal(period.from, "2026-12-25");
  assert.equal(period.to, "2026-12-31");
  assert.equal(period.days, 7);
  assert.equal(period.previous.from, "2026-12-18");
  assert.equal(period.previous.to, "2026-12-24");
  assert.equal(period.startAt.toISOString(), "2026-12-24T18:30:00.000Z");
  assert.equal(period.endAt.toISOString(), "2026-12-31T18:30:00.000Z");

  assert.throws(() => resolvePeriod({ preset: "custom", from: "2026-12-10", to: "2026-12-01" }, 366, now));
  assert.throws(() => resolvePeriod({ preset: "custom", from: "2025-01-01", to: "2026-12-31" }, 366, now));

  assert.equal(percentChange(100, 0), null);
  assert.equal(percentChange(null, 50), null);
  assert.equal(percentChange(150, 100), 50);
  assert.equal(safeRatio(10, 0), null);

  // Negative net collection when historical refunds exceed current-period collections must stay negative.
  const net = computeCollectionTotals({ onlineCapturedMinor: 5000, codCollectedMinor: 2000, refundsProcessedMinor: 12000 });
  assert.equal(net.grossCollectionsMinor, 7000);
  assert.equal(net.netCollectionsMinor, -5000);
});

test("CSV export neutralizes spreadsheet formula injection and control characters", () => {
  assert.equal(csvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(csvCell("+1+1"), "'+1+1");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@cmd|' /C calc'!A0"), "'@cmd|' /C calc'!A0");
  assert.equal(csvCell("\t=cmd"), "'\t=cmd");
  assert.equal(csvCell("  =cmd"), "'  =cmd");
  assert.equal(csvCell("hello, \"world\"\x00"), "\"hello, \"\"world\"\"\"");
  assert.equal(csvCell(49900), "49900");
  assert.equal(csvCell(null), "");
  const csv = buildCsv(["name", "note"], [{ name: "Paneer", note: "=1+1" }]);
  assert.equal(csv, "name,note\r\nPaneer,'=1+1");
});

test("Phase 14 validators reject secret fields in settings and enforce strict schemas", () => {
  assert.equal(settingsUpdateBody.safeParse({ version: 0, reason: "Test", razorpayKeySecret: "secret" }).success, false);
  assert.equal(settingsUpdateBody.safeParse({ version: 0, reason: "Test", mongoUri: "mongodb://x" }).success, false);
  assert.equal(settingsUpdateBody.safeParse({ version: 0, reason: "Test", displayName: "FOODBOX" }).success, true);
  assert.equal(analyticsQuery.safeParse({ preset: "custom" }).success, false);
  assert.equal(reportCreateBody.safeParse({ type: "orders", format: "xlsx", from: "2026-12-01", to: "2026-12-02", purpose: "Check" }).success, false);
  assert.equal(reportCreateBody.safeParse({ type: "orders", format: "csv", from: "2026-12-01", to: "2026-12-02", purpose: "Monthly review" }).success, true);
});

test("Phase 14 models hide private report content and keep history append-only", async () => {
  const report = new AdminReport({
    type: "orders",
    format: "csv",
    requestedBy: new Types.ObjectId(),
    requiredPermission: "reports.export.ops",
    purpose: "Check export",
    columns: ["orderNumber"],
    content: "orderNumber\r\nFBX-1",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await report.validate();
  assert.equal(AdminReport.schema.path("content").options.select, false);

  const staff = new StaffProfile({ user: new Types.ObjectId(), profile: "FINANCE_MANAGER" });
  await staff.validate();

  const restriction = new CustomerRestriction({
    user: new Types.ObjectId(), action: "RESTRICTED", reason: "Policy breach",
    previousStatus: "ACTIVE", newStatus: "SUSPENDED", actor: new Types.ObjectId(),
  });
  await restriction.validate();
  await assert.rejects(async () => CustomerRestriction.updateOne({}, {}), /cannot be changed or deleted/i);
  await assert.rejects(async () => BusinessSettingsHistory.deleteOne({}), /cannot be changed or deleted/i);

  const hist = new BusinessSettingsHistory({
    settingsVersion: 1, changedFields: ["displayName"], snapshot: { displayName: "FOODBOX" },
    reason: "Update name", effectiveFrom: new Date(), actor: new Types.ObjectId(),
  });
  await hist.validate();
});
