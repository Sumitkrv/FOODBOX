// Codes of the inventory and their English names. A unit test compares them with the ones the API uses.
export const batchStatuses = [["AVAILABLE", "Usable"], ["QUARANTINED", "In quarantine"], ["RECALLED", "Recalled"], ["ARCHIVED", "Archived"]];
export const movementTypes = [
  ["RECEIPT", "Received"], ["RESERVATION", "Reserved"], ["RELEASE", "Reservation released"], ["CONSUMPTION", "Issued to an order"], ["POSITIVE_ADJUSTMENT", "Corrected up"],
  ["NEGATIVE_ADJUSTMENT", "Corrected down"], ["WASTE", "Wasted"], ["QUARANTINE", "Put in quarantine"], ["RECALL", "Recalled"], ["STATUS_CHANGE", "Status changed"],
];
export const reservationStates = [
  ["HELD", "On hold"], ["COMMITTED", "Promised to an order"], ["RELEASED", "Released"], ["EXPIRED", "Hold expired"], ["CONSUMED", "Issued"], ["INVALIDATED", "Hold ended, batch blocked"],
];
export const adjustmentTypes = [
  ["COUNT", "I counted the batch"], ["FOUND", "Found more"], ["MISSING", "Something is missing"], ["DAMAGED", "Damaged, still to be thrown away"], ["WASTE", "Thrown away (waste)"],
];
export const wasteReasons = [
  ["EXPIRED", "Expired"], ["DAMAGED_PACKAGING", "Damaged packaging"], ["SPOILAGE", "Spoiled"], ["QUALITY_REJECTION", "Quality not good enough"], ["HANDLING_LOSS", "Lost while handling"], ["DISCREPANCY", "Unexplained difference"],
];
export const alertTypes = [["LOW_STOCK", "Low stock"], ["NEAR_EXPIRY", "Expires soon"], ["EXPIRED", "Expired"]];
export const alertStates = [["ACTIVE", "New"], ["ACKNOWLEDGED", "Seen"], ["RESOLVED", "Resolved"]];
export const stockLevels = [["OK", "Enough"], ["REORDER", "Time to reorder"], ["LOW", "Low"], ["OUT", "Out of stock"]];
export const batchSorts = [["received", "Newest delivery"], ["expiry", "Earliest expiry"], ["quantity", "Most on hand"], ["reference", "Reference"]];
export const expiryPolicies = [["tracked", "It has an expiry date"], ["non-expiring", "It does not expire"]];
/** Why a batch cannot be used. */
export const blockReasons = [...batchStatuses.slice(1), ["EXPIRED", "Expired"], ["EXPIRY_UNKNOWN", "Expiry date not known"]];
export const expiryStates = [["OK", "Not soon"], ["SOON", "Expires soon"], ["EXPIRED", "Expired"], ["NOT_EXPIRING", "Does not expire"], ["UNKNOWN", "Expiry date not known"]];
