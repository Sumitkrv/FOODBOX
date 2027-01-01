// Frontend labels for Phase 15 vocabulary.
// Unit-tested for exact parity with `server/src/utils/engagement-fields.js`.

export const reviewStatusLabels = Object.freeze({
  pending: "Pending review",
  published: "Published",
  rejected: "Rejected",
  hidden: "Hidden",
  withdrawn: "Withdrawn",
});

export const reviewReportReasonLabels = Object.freeze({
  spam: "Spam",
  harassment: "Harassment",
  personal_info: "Personal information",
  malicious_link: "Malicious link",
  unrelated: "Unrelated content",
  fraudulent: "Suspected fake review",
  other: "Other",
});

export const reviewReportStatusLabels = Object.freeze({
  OPEN: "Open",
  REVIEWED: "Reviewed",
  DISMISSED: "Dismissed",
});

export const reviewSortLabels = Object.freeze({
  recent: "Most recent",
  highest: "Highest rating",
  lowest: "Lowest rating",
  helpful: "Most helpful",
});

export const notificationCategoryLabels = Object.freeze({
  order: "Orders",
  payment: "Payments",
  subscription: "Subscriptions",
  support: "Support",
  security: "Security",
  admin_alert: "Alerts",
});

export const notificationChannelLabels = Object.freeze({
  in_app: "In-app",
  email: "Email",
  push: "Push",
});

export const deliveryAttemptStatusLabels = Object.freeze({
  QUEUED: "Queued",
  ATTEMPTING: "Attempting",
  PROVIDER_ACCEPTED: "Provider accepted",
  FAILED: "Failed",
  UNKNOWN: "Unknown outcome",
  SUPPRESSED: "Suppressed",
  EXPIRED: "Expired",
});

export const supportCategoryLabels = Object.freeze({
  order_issue: "Order issue",
  delivery_issue: "Delivery issue",
  payment_issue: "Payment issue",
  refund_issue: "Refund issue",
  subscription_issue: "Subscription issue",
  product_quality: "Food quality / safety",
  missing_ingredient: "Missing ingredient",
  account_issue: "Account issue",
  other: "Other",
});

export const supportPriorityLabels = Object.freeze({
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
});

export const supportStatusLabels = Object.freeze({
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  WAITING_FOR_CUSTOMER: "Waiting for you",
  WAITING_FOR_INTERNAL: "Investigating",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  REOPENED: "Reopened",
});

export const helpCategoryLabels = Object.freeze({
  getting_started: "Getting started",
  meal_kit_ordering: "Meal kit ordering",
  build_your_box: "Build Your Own Box",
  delivery: "Delivery",
  payment: "Payment",
  refunds: "Refunds",
  subscriptions: "Subscriptions",
  account_security: "Account security",
  contact_support: "Contact support",
});

export const helpStatusLabels = Object.freeze({
  draft: "Draft",
  published: "Published",
  archived: "Archived",
});
