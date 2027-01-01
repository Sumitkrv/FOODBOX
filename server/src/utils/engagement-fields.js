// Shared vocabulary for Phase 15 reviews, notifications, support tickets, and help center.
// Unit-tested for exact parity with `src/lib/engagement-labels.js`.

export const reviewStatuses = Object.freeze([
  "pending",
  "published",
  "rejected",
  "hidden",
  "withdrawn",
]);

export const reviewReportReasons = Object.freeze([
  "spam",
  "harassment",
  "personal_info",
  "malicious_link",
  "unrelated",
  "fraudulent",
  "other",
]);

export const reviewReportStatuses = Object.freeze([
  "OPEN",
  "REVIEWED",
  "DISMISSED",
]);

export const reviewSortOptions = Object.freeze([
  "recent",
  "highest",
  "lowest",
  "helpful",
]);

export const notificationCategories = Object.freeze([
  "order",
  "payment",
  "subscription",
  "support",
  "security",
  "admin_alert",
]);

export const notificationChannels = Object.freeze([
  "in_app",
  "email",
  "push",
]);

export const deliveryAttemptStatuses = Object.freeze([
  "QUEUED",
  "ATTEMPTING",
  "PROVIDER_ACCEPTED",
  "FAILED",
  "UNKNOWN",
  "SUPPRESSED",
  "EXPIRED",
]);

export const supportCategories = Object.freeze([
  "order_issue",
  "delivery_issue",
  "payment_issue",
  "refund_issue",
  "subscription_issue",
  "product_quality",
  "missing_ingredient",
  "account_issue",
  "other",
]);

export const supportPriorities = Object.freeze([
  "low",
  "medium",
  "high",
  "urgent",
]);

export const supportStatuses = Object.freeze([
  "OPEN",
  "IN_PROGRESS",
  "WAITING_FOR_CUSTOMER",
  "WAITING_FOR_INTERNAL",
  "RESOLVED",
  "CLOSED",
  "REOPENED",
]);

export const supportTransitions = Object.freeze({
  OPEN: Object.freeze(["IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_INTERNAL", "RESOLVED", "CLOSED"]),
  IN_PROGRESS: Object.freeze(["WAITING_FOR_CUSTOMER", "WAITING_FOR_INTERNAL", "RESOLVED", "CLOSED"]),
  WAITING_FOR_CUSTOMER: Object.freeze(["IN_PROGRESS", "WAITING_FOR_INTERNAL", "RESOLVED", "CLOSED"]),
  WAITING_FOR_INTERNAL: Object.freeze(["IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"]),
  RESOLVED: Object.freeze(["CLOSED", "REOPENED"]),
  CLOSED: Object.freeze(["REOPENED"]),
  REOPENED: Object.freeze(["IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_INTERNAL", "RESOLVED", "CLOSED"]),
});

export const helpCategories = Object.freeze([
  "getting_started",
  "meal_kit_ordering",
  "build_your_box",
  "delivery",
  "payment",
  "refunds",
  "subscriptions",
  "account_security",
  "contact_support",
]);

export const helpStatuses = Object.freeze([
  "draft",
  "published",
  "archived",
]);
