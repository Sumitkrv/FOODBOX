// Shared vocabulary for Phase 14 administration, staff permissions, reporting, exceptions, and settings.
// A unit test compares these exports with `src/lib/admin-labels.js`.

export const staffProfiles = Object.freeze([
  "OWNER",
  "OPERATIONS_MANAGER",
  "CATALOGUE_INVENTORY_MANAGER",
  "FINANCE_MANAGER",
  "READ_ONLY_ANALYST",
]);

export const adminPermissions = Object.freeze([
  "dashboard.read",
  "analytics.read",
  "catalogue.read",
  "catalogue.write",
  "catalogue.publish",
  "inventory.read",
  "inventory.write",
  "inventory.issue",
  "orders.read",
  "orders.write",
  "orders.cancel",
  "customers.read",
  "customers.manage",
  "payments.read",
  "payments.reconcile",
  "refunds.create",
  "coupons.read",
  "coupons.write",
  "subscriptions.read",
  "subscriptions.write",
  "delivery.read",
  "delivery.manage",
  "delivery.assign",
  "cash.reconcile",
  "reports.read",
  "reports.export.ops",
  "reports.export.finance",
  "reports.export.customers",
  "audit.read",
  "staff.read",
  "staff.manage",
  "settings.read",
  "settings.write",
  "reviews.moderate",
  "support.read",
  "support.manage",
  "support.internal_note",
  "help.read",
  "help.write",
  "help.publish",
  "notifications.read",
  "notifications.manage",
]);

export const profilePermissions = Object.freeze({
  OWNER: Object.freeze([...adminPermissions]),
  OPERATIONS_MANAGER: Object.freeze([
    "dashboard.read", "analytics.read",
    "catalogue.read", "inventory.read", "inventory.issue",
    "orders.read", "orders.write", "orders.cancel",
    "customers.read",
    "payments.read",
    "coupons.read",
    "subscriptions.read", "subscriptions.write",
    "delivery.read", "delivery.manage", "delivery.assign", "cash.reconcile",
    "reports.read", "reports.export.ops",
    "audit.read",
    "settings.read",
    "reviews.moderate",
    "support.read", "support.manage", "support.internal_note",
    "help.read",
    "notifications.read",
  ]),
  CATALOGUE_INVENTORY_MANAGER: Object.freeze([
    "dashboard.read", "analytics.read",
    "catalogue.read", "catalogue.write", "catalogue.publish",
    "inventory.read", "inventory.write", "inventory.issue",
    "orders.read",
    "coupons.read", "coupons.write",
    "subscriptions.read", "subscriptions.write",
    "reports.read", "reports.export.ops",
    "settings.read",
    "help.read", "help.write",
  ]),
  FINANCE_MANAGER: Object.freeze([
    "dashboard.read", "analytics.read",
    "orders.read",
    "customers.read",
    "payments.read", "payments.reconcile", "refunds.create",
    "coupons.read",
    "subscriptions.read",
    "delivery.read", "cash.reconcile",
    "reports.read", "reports.export.finance",
    "audit.read",
    "settings.read",
  ]),
  READ_ONLY_ANALYST: Object.freeze([
    "dashboard.read", "analytics.read",
    "catalogue.read", "inventory.read", "orders.read", "customers.read",
    "payments.read", "coupons.read", "subscriptions.read", "delivery.read",
    "reports.read",
    "settings.read",
    "help.read",
    "notifications.read",
  ]),
});

export const reportTypes = Object.freeze([
  "orders",
  "order_values",
  "collections",
  "refunds",
  "cod_collections",
  "cash_handovers",
  "products",
  "inventory_movements",
  "ingredient_forecast",
  "subscriptions",
  "delivery_performance",
  "audit_history",
]);

export const reportFormats = Object.freeze(["csv"]);
export const reportStatuses = Object.freeze(["READY", "EXPIRED", "FAILED"]);

export const reportPermissions = Object.freeze({
  orders: "reports.export.ops",
  order_values: "reports.export.finance",
  collections: "reports.export.finance",
  refunds: "reports.export.finance",
  cod_collections: "reports.export.finance",
  cash_handovers: "reports.export.finance",
  products: "reports.export.ops",
  inventory_movements: "reports.export.ops",
  ingredient_forecast: "reports.export.ops",
  subscriptions: "reports.export.ops",
  delivery_performance: "reports.export.ops",
  audit_history: "audit.read",
});

export const exceptionTypes = Object.freeze([
  "EXPIRING_BATCH",
  "BLOCKED_RESERVATION",
  "PAYMENT_EXCEPTION",
  "REFUND_PENDING",
  "PAYMENT_JOB_EXHAUSTED",
  "SUBSCRIPTION_RECONCILIATION",
  "MISSED_SELECTION",
  "FAILED_DELIVERY",
  "CASH_DISCREPANCY",
  "CLOSURE_REQUEST",
  "ORDER_EXCEPTION",
]);

export const exceptionPriorities = Object.freeze(["high", "medium", "low"]);
export const datePresets = Object.freeze(["today", "7d", "30d", "month", "custom"]);
export const groupIntervals = Object.freeze(["day", "week", "month"]);
