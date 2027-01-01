// Vocabulary for weekly menus, meal box plans, and subscriptions.
// A unit test compares every code list with `server/src/utils/subscription-fields.js`.

export const menuStatuses = [
  ["DRAFT", "Draft"],
  ["SCHEDULED", "Scheduled"],
  ["PUBLISHED", "Published"],
  ["CLOSED", "Closed"],
  ["ARCHIVED", "Archived"],
];

export const planStatuses = [
  ["DRAFT", "Draft"],
  ["PUBLISHED", "Published"],
  ["ARCHIVED", "Archived"],
];

export const pricingStrategies = [
  ["FIXED", "Fixed box price"],
  ["PER_MEAL", "Per-meal pricing"],
  ["PER_SERVING", "Per-serving pricing"],
];

export const frequencies = [
  ["WEEKLY", "Every week"],
  ["FORTNIGHTLY", "Every 2 weeks"],
  ["MONTHLY", "Every month"],
];

export const billingModes = [
  ["MANUAL_RENEWAL", "Manual renewal"],
  ["AUTO_RENEWAL", "Automatic renewal"],
];

export const subscriptionStatuses = [
  ["AWAITING_AUTHORIZATION", "Awaiting authorization"],
  ["ACTIVE", "Active"],
  ["PAUSE_REQUESTED", "Pause requested"],
  ["PAUSED", "Paused"],
  ["PAST_DUE", "Past due"],
  ["CANCEL_REQUESTED", "Cancellation requested"],
  ["CANCELLED", "Cancelled"],
  ["COMPLETED", "Completed"],
  ["RECONCILIATION_REQUIRED", "Needs attention"],
];

export const cycleStatuses = [
  ["UPCOMING", "Upcoming"],
  ["SELECTION_REQUIRED", "Choose meals"],
  ["LOCKED", "Locked"],
  ["AWAITING_PAYMENT", "Awaiting payment"],
  ["ORDER_CONFIRMED", "Order confirmed"],
  ["SKIPPED", "Skipped"],
  ["EXPIRED", "Expired"],
  ["FAILED", "Payment failed"],
  ["RECONCILIATION_REQUIRED", "Needs attention"],
];

export const subscriptionLabel = (pairs, value) => pairs.find(([code]) => code === value)?.[1] ?? value;

export function subscriptionTone(status) {
  if (["ACTIVE", "PUBLISHED", "ORDER_CONFIRMED"].includes(status)) return "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200";
  if (["AWAITING_AUTHORIZATION", "PAUSE_REQUESTED", "CANCEL_REQUESTED", "SELECTION_REQUIRED", "AWAITING_PAYMENT", "LOCKED", "SCHEDULED", "PAST_DUE"].includes(status)) {
    return "bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200";
  }
  if (["RECONCILIATION_REQUIRED", "FAILED"].includes(status)) return "bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200";
  return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";
}

export const boxEventLabel = (type) => type.replaceAll("_", " ").toLowerCase().replace(/^\w/, (ch) => ch.toUpperCase());

export const planPriceHint = (plan) => {
  const pricing = plan?.pricing;
  if (!pricing) return "";
  if (pricing.strategy === "FIXED") {
    const lowest = pricing.fixed?.reduce((min, row) => Math.min(min, row.priceMinor), Infinity);
    return Number.isFinite(lowest) ? lowest : null;
  }
  if (pricing.strategy === "PER_MEAL") {
    const lowest = pricing.perMeal?.reduce((min, row) => Math.min(min, row.priceMinor), Infinity);
    return Number.isFinite(lowest) ? lowest : null;
  }
  return pricing.perServingMinor ?? null;
};

export const mealCountTotal = (meals = []) => meals.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

/** Converts IST `YYYY-MM-DD` and `HH:MM` into an ISO timestamp with explicit +05:30 offset. */
export const istMoment = (date, time = "23:59") => `${date}T${time}:00+05:30`;

/** Splits an ISO timestamp into IST date and HH:MM inputs for form controls. */
export function toIstInputs(iso) {
  if (!iso) return { date: "", time: "18:00" };
  const dateObj = new Date(iso);
  if (Number.isNaN(dateObj.getTime())) return { date: "", time: "18:00" };
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(dateObj);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}
