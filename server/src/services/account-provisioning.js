import { User } from "../models/index.js";
import { accountStatus, roles } from "../models/user.js";
import { accountName, email, password } from "../validators/auth.js";

export const staffRoles = [roles.admin, roles.deliveryAgent];

// Creates a staff account on an operator's instruction. It never changes an account that already exists.
export async function provisionStaff(input, { passwords, record }) {
  if (!staffRoles.includes(input.role)) throw new Error(`Choose a role: ${staffRoles.join(" or ")}.`);
  const checked = { name: accountName.safeParse(input.name), email: email.safeParse(input.email), password: password.safeParse(input.password) };
  const problems = Object.entries(checked).filter(([, result]) => !result.success).map(([field, { error }]) => `${field}: ${error.issues[0].message}`);
  if (problems.length) throw new Error(`Check the account details. ${problems.join(" ")}`);
  const person = { name: checked.name.data, email: checked.email.data };
  await User.createIndexes();
  if (await User.exists({ email: person.email })) throw new Error("That email belongs to an existing account. Choose an unused address.");
  await passwords.assertAcceptable(checked.password.data, person);
  let user;
  try {
    user = await User.create({
      ...person, role: input.role, status: accountStatus.active, emailVerifiedAt: new Date(),
      passwordHash: await passwords.hash(checked.password.data),
    });
  } catch (error) {
    if (error.code === 11000) throw new Error("That email belongs to an existing account. Choose an unused address.", { cause: error });
    throw error;
  }
  await record("ACCOUNT_PROVISIONED", { user: user.id, detail: input.role });
  return user;
}
