// Vocabulary for delivery partners, dispatch assignments, exceptions, and cash custody.
// A unit test compares every code list with `server/src/utils/delivery-agent-fields.js`.

export const agentAccountStatuses = [
  ["ACTIVE", "Active"],
  ["INACTIVE", "Inactive"],
  ["SUSPENDED", "Suspended"],
];

export const agentAvailability = [
  ["AVAILABLE", "Available"],
  ["BUSY", "Busy"],
  ["OFFLINE", "Offline"],
];

export const vehicleTypes = [
  ["BICYCLE", "Bicycle"],
  ["SCOOTER", "Scooter"],
  ["MOTORCYCLE", "Motorcycle"],
  ["CAR", "Car"],
  ["VAN", "Van"],
];

export const assignmentStatuses = [
  ["OFFERED", "Offered"],
  ["ACCEPTED", "Accepted"],
  ["DECLINED", "Declined"],
  ["EXPIRED", "Expired"],
  ["PICKED_UP", "Picked up"],
  ["COMPLETED", "Completed"],
  ["FAILED", "Failed"],
  ["REVOKED", "Revoked"],
];

export const declineReasons = [
  ["OUT_OF_AREA", "Outside current area"],
  ["AT_CAPACITY", "At workload capacity"],
  ["SHIFT_ENDING", "Shift ending soon"],
  ["VEHICLE_ISSUE", "Vehicle issue"],
  ["OTHER", "Other reason"],
];

export const failureReasons = [
  ["CUSTOMER_UNAVAILABLE", "Customer unavailable"],
  ["ADDRESS_ISSUE", "Address issue"],
  ["UNABLE_TO_CONTACT", "Unable to contact recipient"],
  ["PACKAGE_DAMAGE", "Package damaged"],
  ["COD_ISSUE", "COD collection issue"],
  ["OPERATIONAL_DELAY", "Operational delay"],
  ["OTHER", "Other documented reason"],
];

export const handoverStatuses = [
  ["PENDING_HANDOVER", "Pending handover"],
  ["HANDOVER_RECORDED", "Handover recorded"],
  ["RECONCILED", "Reconciled"],
  ["DISPUTED", "Disputed"],
];

export const deliveryLabel = (pairs, code) => pairs.find(([value]) => value === code)?.[1] ?? code;

export function assignmentTone(status) {
  if (["COMPLETED", "RECONCILED", "AVAILABLE", "ACTIVE"].includes(status)) return "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200";
  if (["OFFERED", "ACCEPTED", "PICKED_UP", "BUSY", "HANDOVER_RECORDED", "PENDING_HANDOVER"].includes(status)) return "bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200";
  if (["FAILED", "DISPUTED", "SUSPENDED"].includes(status)) return "bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200";
  return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";
}
