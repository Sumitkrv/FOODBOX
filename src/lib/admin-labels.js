// Frontend labels for Phase 14 admin vocabulary.
// Unit-tested for exact parity with `server/src/utils/admin-fields.js`.

export const staffProfileLabels = Object.freeze({
  OWNER: "Owner / Security Admin",
  OPERATIONS_MANAGER: "Operations Manager",
  CATALOGUE_INVENTORY_MANAGER: "Catalogue & Inventory Manager",
  FINANCE_MANAGER: "Finance Manager",
  READ_ONLY_ANALYST: "Read-Only Analyst",
});

export const permissionLabels = Object.freeze({
  "dashboard.read": "View dashboard & exceptions",
  "analytics.read": "View analytics",
  "catalogue.read": "View catalogue",
  "catalogue.write": "Edit catalogue",
  "catalogue.publish": "Publish products",
  "inventory.read": "View inventory",
  "inventory.write": "Manage batches & adjustments",
  "inventory.issue": "Issue stock for orders",
  "orders.read": "View orders",
  "orders.write": "Manage order fulfillment",
  "orders.cancel": "Cancel orders",
  "customers.read": "View customers",
  "customers.manage": "Restrict / restore customers",
  "payments.read": "View payments",
  "payments.reconcile": "Reconcile payments & COD",
  "refunds.create": "Initiate refunds",
  "coupons.read": "View coupons",
  "coupons.write": "Manage coupons",
  "subscriptions.read": "View subscriptions & menus",
  "subscriptions.write": "Manage subscriptions & menus",
  "delivery.read": "View dispatch & delivery",
  "delivery.manage": "Manage agents & zones",
  "delivery.assign": "Assign deliveries",
  "cash.reconcile": "Reconcile cash handovers",
  "reports.read": "View reports",
  "reports.export.ops": "Export operations reports",
  "reports.export.finance": "Export finance reports",
  "reports.export.customers": "Export customer reports",
  "audit.read": "View audit history",
  "staff.read": "View staff accounts",
  "staff.manage": "Manage staff & permissions",
  "settings.read": "View business settings",
  "settings.write": "Update business settings",
  "reviews.moderate": "Moderate reviews & reply",
  "support.read": "View support tickets",
  "support.manage": "Reply, assign & transition tickets",
  "support.internal_note": "Add internal support notes",
  "help.read": "View help articles",
  "help.write": "Create & edit help drafts",
  "help.publish": "Publish & archive help articles",
  "notifications.read": "View notification deliveries",
  "notifications.manage": "Retry notification deliveries",
});

export const reportTypeLabels = Object.freeze({
  orders: "Orders",
  order_values: "Confirmed Order Values",
  collections: "Payment Collections",
  refunds: "Refunds",
  cod_collections: "COD Collections",
  cash_handovers: "Cash Handovers",
  products: "Product Performance",
  inventory_movements: "Inventory Movements",
  ingredient_forecast: "Ingredient Forecast",
  subscriptions: "Subscription Activity",
  delivery_performance: "Delivery Performance",
  audit_history: "Audit History",
});

export const reportFormatLabels = Object.freeze({
  csv: "CSV",
});

export const reportStatusLabels = Object.freeze({
  READY: "Ready",
  EXPIRED: "Expired",
  FAILED: "Failed",
});

export const exceptionTypeLabels = Object.freeze({
  EXPIRING_BATCH: "Expiring Batch",
  BLOCKED_RESERVATION: "Blocked Reservation",
  PAYMENT_EXCEPTION: "Payment Exception",
  REFUND_PENDING: "Refund Reconciliation",
  PAYMENT_JOB_EXHAUSTED: "Exhausted Payment Job",
  SUBSCRIPTION_RECONCILIATION: "Subscription Reconciliation",
  MISSED_SELECTION: "Missed Meal Selection",
  FAILED_DELIVERY: "Failed Delivery",
  CASH_DISCREPANCY: "Cash Discrepancy",
  CLOSURE_REQUEST: "Account Closure Review",
  ORDER_EXCEPTION: "Order Exception",
});

export const exceptionPriorityLabels = Object.freeze({
  high: "High",
  medium: "Medium",
  low: "Low",
});

export const datePresetLabels = Object.freeze({
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  month: "This month",
  custom: "Custom range",
});

export const groupIntervalLabels = Object.freeze({
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
});

export function formatDelta(changePct) {
  if (changePct === null || changePct === undefined) return "N/A vs prior period";
  const sign = changePct > 0 ? "+" : "";
  return `${sign}${changePct}% vs prior period`;
}
