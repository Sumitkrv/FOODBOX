import { Address, DeliverySlot, DeliveryZone, User } from "../models/index.js";
import { weekdays } from "../utils/delivery-fields.js";
import { dayAfter, dayOf } from "../utils/india-time.js";
import { changeAddress } from "./addresses.js";
import { generateSlots, saveZone } from "./admin-delivery.js";

export const sampleArea = {
  name: "TEST AREA - not a real FOODBOX area", postalCodes: ["999001", "999002"], city: "Testville", stateName: "Test State",
  baseFeeMinor: 4900, minimumSubtotalMinor: 0, freeDeliveryFromMinor: 150_000, leadTimeMinutes: 120, deliveryDays: [...weekdays], state: "active",
};
const windows = [{ startTime: "10:00", endTime: "13:00" }, { startTime: "18:00", endTime: "21:00" }];
const sampleAddress = {
  recipientName: "Test Customer", phone: "+919000000000", building: "Flat 1, Test House", line1: "Example Street", city: sampleArea.city, state: sampleArea.stateName,
  postalCode: sampleArea.postalCodes[0], countryCode: "IN", label: "OTHER", labelName: "Test address",
};

/**
 * A made-up delivery area with windows for the next days, for local work. It uses the same functions
 * as Admin. A repeated run adds only the dates that are missing and never changes what is there,
 * also when somebody edited or archived the area.
 */
export async function seedDelivery({ horizonDays = 7, customerEmail, dryRun = false } = {}) {
  const area = await DeliveryZone.findOne({ name: sampleArea.name }).select("_id status").lean();
  const customer = customerEmail && await User.findOne({ email: customerEmail.trim().toLowerCase(), role: "CUSTOMER" }).select("_id").lean();
  if (customerEmail && !customer) throw new Error("No customer has this email address. Create the account in the shop first.");
  const report = { area: area ? "existing" : "created", created: 0, existing: 0, address: customer ? (await Address.exists({ user: customer._id, postalCode: { $in: sampleArea.postalCodes }, archivedAt: null })) ? "existing" : "created" : "none" };
  if (area?.status === "archived") return { ...report, area: "archived", address: "none" };
  if (dryRun) return { ...report, existing: area ? await DeliverySlot.countDocuments({ zone: area._id }) : 0 };

  const admin = await User.findOne({ role: "ADMIN", status: "ACTIVE" }).select("_id").sort({ _id: 1 }).lean();
  if (!admin) throw new Error("Create an administrator first with `npm run admin:bootstrap`. Every change of a delivery area names a person.");
  const context = { actor: admin._id }, today = dayOf(new Date());
  const zoneId = area ? String(area._id) : (await saveZone(null, sampleArea, context)).id;
  const slots = await generateSlots({ zoneId, from: today, to: dayAfter(today, horizonDays), days: [...weekdays], windows, capacity: 10, cutoffMinutes: 180, surchargeMinor: 0 }, context);
  if (report.address === "created") await changeAddress(customer._id, { input: sampleAddress });
  return { ...report, created: slots.created, existing: slots.existing };
}
