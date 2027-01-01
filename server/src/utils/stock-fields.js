// Words of the inventory. A unit test compares them with the labels in the admin pages.
export const batchStatuses = ["AVAILABLE", "QUARANTINED", "RECALLED", "ARCHIVED"];
export const expiryPolicies = ["tracked", "non-expiring"];
export const movementTypes = [
  "RECEIPT", "RESERVATION", "RELEASE", "CONSUMPTION", "POSITIVE_ADJUSTMENT", "NEGATIVE_ADJUSTMENT", "WASTE", "QUARANTINE", "RECALL", "STATUS_CHANGE",
];
export const reservationStates = ["HELD", "COMMITTED", "RELEASED", "EXPIRED", "CONSUMED", "INVALIDATED"];
/** States in which a reservation still holds stock. */
export const holdingStates = ["HELD", "COMMITTED"];
export const adjustmentTypes = ["COUNT", "FOUND", "MISSING", "DAMAGED", "WASTE"];
export const wasteReasons = ["EXPIRED", "DAMAGED_PACKAGING", "SPOILAGE", "QUALITY_REJECTION", "HANDLING_LOSS", "DISCREPANCY"];
export const alertTypes = ["LOW_STOCK", "NEAR_EXPIRY", "EXPIRED"];
export const alertStates = ["ACTIVE", "ACKNOWLEDGED", "RESOLVED"];
export const availabilityStates = ["AVAILABLE", "UNAVAILABLE", "UNKNOWN"];
export const batchSorts = ["received", "expiry", "quantity", "reference"];
export const stockLevels = ["OK", "REORDER", "LOW", "OUT"];

/** Every allowed change of a batch. A recalled batch never becomes available again. */
export const batchTransitions = {
  AVAILABLE: ["QUARANTINED", "RECALLED", "ARCHIVED"],
  QUARANTINED: ["AVAILABLE", "RECALLED", "ARCHIVED"],
  RECALLED: ["ARCHIVED"],
  ARCHIVED: [],
};

/** Every allowed change of a reservation. The last four states are final. */
export const reservationTransitions = {
  HELD: ["COMMITTED", "RELEASED", "EXPIRED", "INVALIDATED"],
  COMMITTED: ["RELEASED", "CONSUMED"],
  RELEASED: [], EXPIRED: [], CONSUMED: [], INVALIDATED: [],
};
