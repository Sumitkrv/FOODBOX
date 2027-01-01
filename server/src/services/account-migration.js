import { User } from "../models/index.js";
import { accountStatus } from "../models/user.js";

const verified = { emailVerifiedAt: { $type: "date" } };
const steps = [
  ["Active accounts", { status: "active", ...verified }, { $set: { status: accountStatus.active } }],
  ["Accounts waiting for email verification", { status: "active", emailVerifiedAt: { $not: { $type: "date" } } }, { $set: { status: accountStatus.pending } }],
  ["Suspended accounts", { status: "suspended" }, { $set: { status: accountStatus.suspended } }],
  ["Closed accounts", { status: "closed" }, { $set: { status: accountStatus.deactivated } }],
  ["Accounts without a password date", { passwordHash: { $type: "string" }, passwordChangedAt: { $exists: false } }, [{ $set: { passwordChangedAt: "$createdAt" } }]],
];

// Moves accounts saved before Phase 3 to the current status names. Each step only matches old records,
// so it can run again. The native driver is used because the old names no longer pass the model's rules.
export async function migrateAccounts({ apply = false } = {}) {
  const report = [];
  for (const [label, filter, update] of steps) {
    const count = apply
      ? (await User.collection.updateMany(filter, update)).modifiedCount
      : await User.collection.countDocuments(filter);
    report.push({ label, count });
  }
  return report;
}
