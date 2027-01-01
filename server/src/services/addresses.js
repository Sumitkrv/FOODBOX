import { commerceTransaction } from "../config/commerce-transaction.js";
import { Address, CheckoutSession, Subscription, User } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { addressLabels, maxAddresses } from "../utils/delivery-fields.js";
import { endHeld } from "./checkout-holds.js";
import { fingerprintOf } from "./stock-ledger.js";
import { endedSubscriptions } from "../utils/subscription-fields.js";

const ownerFilter = (user) => ({ user, archivedAt: null });
const deliveryFields = ["recipientName", "phone", "building", "line1", "line2", "locality", "landmark", "city", "state", "postalCode", "countryCode", "deliveryInstructions"];
const optionalFields = ["building", "line2", "locality", "landmark", "deliveryInstructions", "labelName"];

export async function ownedAddress(user, id, session) {
  const address = await Address.findOne({ ...ownerFilter(user), _id: id }).session(session ?? null);
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "This delivery address is unavailable.");
  return address;
}

/** Older addresses have free text as their label, such as "Office". It becomes a name under OTHER. */
function labelOf({ label, labelName }) {
  if (!label) return {};
  if (addressLabels.includes(label)) return { label, ...(label === "OTHER" && labelName && { labelName }) };
  const known = label.trim().toUpperCase();
  return addressLabels.includes(known) ? { label: known } : { label: "OTHER", labelName: label };
}

const pick = (address, fields) => Object.fromEntries(fields.filter((field) => address[field] !== undefined && address[field] !== null).map((field) => [field, address[field]]));
export const addressSnapshot = (address) => pick(address, deliveryFields);
const present = (address) => ({
  id: String(address._id), ...labelOf(address), ...pick(address, deliveryFields), isDefault: address.isDefault, version: address.__v ?? 0, createdAt: address.createdAt, updatedAt: address.updatedAt,
});

export const readAddress = async (user, id) => present(await ownedAddress(user, id));
export async function listAddresses(user) {
  return (await Address.find(ownerFilter(user)).sort({ isDefault: -1, createdAt: 1, _id: 1 }).limit(maxAddresses * 2).lean()).map(present);
}

/** An open checkout goes to the address that was agreed. It ends when that address changes, and the cart stays. */
async function endCheckoutTo(user, address, session) {
  const open = await CheckoutSession.find({ user, status: "HELD", addressId: address, paymentStartedAt: { $exists: false } }).select("_id").limit(20).session(session).lean();
  for (const { _id } of open) await endHeld(_id, "INVALIDATED", "ADDRESS_CHANGED", { actor: user }, session);
}

export function changeAddress(user, { id, version, input, action }) {
  return commerceTransaction(async (session) => {
    // Every change of a customer's addresses writes here first, so two of them can never leave two defaults or pass the limit.
    await User.updateOne({ _id: user }, { $inc: { addressRevision: 1 } }, { session, timestamps: false });
    const address = id ? await ownedAddress(user, id, session) : new Address({ user });
    if (version !== undefined && (address.__v ?? 0) !== version) throw new AppError(409, "ADDRESS_CHANGED", "This address changed on another page or device. Check it and try again.");
    if (action === "remove") {
      if (await Subscription.exists({ user, address: address.id, status: { $nin: endedSubscriptions } }).session(session)) {
        throw new AppError(409, "ADDRESS_IN_USE", "Change the delivery address on your subscription first.");
      }
      await endCheckoutTo(user, address._id, session);
      const wasDefault = address.isDefault;
      address.isDefault = false;
      address.archivedAt = new Date();
      await address.save({ session });
      // The oldest address that is left becomes the default.
      if (wasDefault) await Address.findOneAndUpdate(ownerFilter(user), { $set: { isDefault: true }, $inc: { __v: 1 } }, { sort: { createdAt: 1, _id: 1 }, session });
      return null;
    }
    const saved = address.isNew ? await Address.countDocuments(ownerFilter(user)).session(session) : 1;
    if (address.isNew && saved >= maxAddresses) throw new AppError(422, "ADDRESS_LIMIT", `You can save up to ${maxAddresses} addresses. Remove one that you no longer need.`);
    if (input) {
      const { isDefault, ...fields } = input, before = fingerprintOf(addressSnapshot(address));
      // The form sends the whole address, so a field that is missing was emptied.
      address.set({ ...Object.fromEntries(optionalFields.map((field) => [field, undefined])), label: undefined, ...fields });
      if (!address.isNew && fingerprintOf(addressSnapshot(address)) !== before) await endCheckoutTo(user, address._id, session);
    }
    if (action === "default" || input?.isDefault || !saved) {
      await Address.updateMany({ ...ownerFilter(user), _id: { $ne: address._id }, isDefault: true }, { $set: { isDefault: false }, $inc: { __v: 1 } }, { session });
      address.isDefault = true;
    }
    await address.save({ session });
    return present(address);
  });
}
