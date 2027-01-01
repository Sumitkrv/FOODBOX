import { setTimeout as delay } from "node:timers/promises";
import { AuthToken, User } from "../models/index.js";
import { accountStatus, roles } from "../models/user.js";
import { isOpaqueToken, opaqueToken, tokenDigest } from "../utils/auth-crypto.js";
import { AppError } from "../utils/app-error.js";
import { authRequired, revokeAllSessions, startSession, transaction } from "./auth-sessions.js";

const linkTypes = {
  verify_email: { path: "/verify-email", minutes: 1440 },
  reset_password: { path: "/reset-password", minutes: 30 },
};
export const linkCooldownMs = 60_000;

const refuse = (reason, error) => Object.assign(error, { reason });
const invalidCredentials = (reason) => refuse(reason, new AppError(401, "INVALID_CREDENTIALS", "The email or password is incorrect."));

function invalidLink() {
  return new AppError(422, "INVALID_LINK", "This link is invalid, has expired, or was already used. Request a new link.");
}

function versionFilter(version) {
  return version ? version : { $in: [0, null] };
}

// The only fields of an account that ever leave the API.
export function userProfile(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    phoneVerified: false,
    imageUrl: user.imageUrl ?? null,
    emailVerified: Boolean(user.emailVerifiedAt),
    createdAt: user.createdAt ?? null,
    role: user.role ?? roles.customer,
    signInMethods: [...(user.passwordChangedAt ? ["password"] : []), ...(user.googleId ? ["google"] : [])],
  };
}

export function accountService(config, { mailer, passwords }) {
  function requireMail() {
    if (!mailer.available) throw new AppError(503, "EMAIL_UNAVAILABLE", "Account email delivery is unavailable.");
  }

  // Each account has one link per purpose, so a new link always replaces the previous one. Within the
  // cooldown the filter does not match, the insert then collides with the unique index, and nothing is sent.
  async function issueLink(user, purpose, extra = {}) {
    const { path, minutes } = linkTypes[purpose];
    const token = opaqueToken();
    const { $unset, ...values } = extra;
    try {
      await AuthToken.updateOne({ user: user.id, purpose, updatedAt: { $lte: new Date(Date.now() - linkCooldownMs) } }, {
        $set: {
          digest: tokenDigest(token), sessionVersion: user.sessionVersion ?? 0,
          expiresAt: new Date(Date.now() + minutes * 60_000), ...values,
        },
        ...($unset && { $unset }),
      }, { upsert: true, runValidators: true, setDefaultsOnInsert: false });
    } catch (error) {
      if (error.code !== 11000) throw error;
      return;
    }
    const url = new URL(path, config.appOrigin);
    // The part after # is never sent to a server, so the token stays out of access logs.
    url.hash = new URLSearchParams({ token }).toString();
    mailer.send(purpose, user.email, { url: url.href, minutes });
  }

  async function completeInUniformTime(begin, milliseconds = 250) {
    await delay(Math.max(0, milliseconds - (Date.now() - begin)));
  }

  const findLink = (token, purpose) => AuthToken.findOne({ digest: tokenDigest(token), purpose, expiresAt: { $gt: new Date() } }).select("+browserDigest");
  const consumeLink = (token, purpose, session) => AuthToken.findOneAndDelete({ digest: tokenDigest(token), purpose, expiresAt: { $gt: new Date() } }).session(session);

  return {
    async register({ name, email, phone, password }, browserToken) {
      requireMail();
      await passwords.assertAcceptable(password, { name, email });
      const begin = Date.now();
      const passwordHash = await passwords.hash(password);
      let created = null;
      try {
        created = await User.create({ name, email, phone, passwordHash, role: roles.customer });
      } catch (error) {
        if (error.code !== 11000 || !error.keyPattern?.email) throw error;
      }
      if (created) {
        await issueLink(created, "verify_email", { browserDigest: tokenDigest(browserToken) });
      } else {
        const existing = await User.findOne({ email }).select("+sessionVersion");
        // Whoever registered first may not own this mailbox, so the owner must choose the password again.
        if (existing?.status === accountStatus.pending) await issueLink(existing, "verify_email", { $unset: { browserDigest: 1 } });
        else if (existing?.status === accountStatus.active) mailer.send("account_exists", existing.email);
      }
      await completeInUniformTime(begin);
      return created;
    },

    async login({ email, password, remember }, device) {
      const user = await User.findOne({ email }).select("+passwordHash +sessionVersion");
      const { correct, outdated } = await passwords.verify(user?.passwordHash, password);
      if (!user) throw invalidCredentials("unknown_account");
      const fail = (reason) => Object.assign(invalidCredentials(reason), { userId: user.id });
      if (!correct) throw fail("wrong_password");
      if (![accountStatus.active, accountStatus.pending].includes(user.status)) throw fail("account_closed");
      if (user.status === accountStatus.pending || !user.emailVerifiedAt) {
        throw Object.assign(refuse("email_not_verified", new AppError(403, "EMAIL_NOT_VERIFIED", "Verify your email before signing in.")), { userId: user.id });
      }
      const upgrade = outdated ? { passwordHash: await passwords.hash(password) } : {};
      await User.updateOne({ _id: user._id, passwordHash: user.passwordHash }, { $set: { lastLoginAt: new Date(), ...upgrade } });
      return startSession(config, user, { remember, device });
    },

    async sendLink(email, purpose) {
      requireMail();
      const begin = Date.now();
      const user = await User.findOne({ email }).select("+sessionVersion");
      // An unverified account has nothing to reset yet. Its verification page also sets the password.
      if (user?.status === accountStatus.pending) await issueLink(user, "verify_email");
      else if (user?.status === accountStatus.active && purpose === "reset_password") await issueLink(user, purpose);
      await completeInUniformTime(begin);
      return user;
    },

    // The browser that registered verifies with one click. Anywhere else the person chooses the password,
    // so nobody can prepare an account with their own password for somebody else's email address.
    async verifyEmail({ token, password }, browserToken) {
      const link = await findLink(token, "verify_email");
      if (!link) throw invalidLink();
      const sameBrowser = link.browserDigest && isOpaqueToken(browserToken) && tokenDigest(browserToken) === link.browserDigest;
      if (!password && !sameBrowser) {
        throw new AppError(409, "PASSWORD_REQUIRED", "Choose your password to finish verifying this email.");
      }
      let credentials = {};
      if (password) {
        await passwords.assertAcceptable(password, await User.findById(link.user) ?? {});
        credentials = { passwordHash: await passwords.hash(password), passwordChangedAt: new Date() };
      }
      const verified = await transaction(async (session) => {
        const used = await consumeLink(token, "verify_email", session);
        if (!used) return null;
        return User.findOneAndUpdate({ _id: used.user, status: accountStatus.pending }, {
          $set: { emailVerifiedAt: new Date(), status: accountStatus.active, ...credentials },
        }, { session });
      });
      if (!verified) throw invalidLink();
      return verified;
    },

    async resetPassword({ token, password }) {
      // Refuse random or expired links before any expensive work. The transaction checks again.
      const link = await findLink(token, "reset_password");
      if (!link) throw invalidLink();
      await passwords.assertAcceptable(password, await User.findById(link.user) ?? {});
      const passwordHash = await passwords.hash(password);
      const user = await transaction(async (session) => {
        const used = await consumeLink(token, "reset_password", session);
        if (!used) return null;
        const updated = await User.findOneAndUpdate({
          _id: used.user, status: accountStatus.active, sessionVersion: versionFilter(used.sessionVersion),
        }, { $set: { passwordHash, passwordChangedAt: new Date() }, $inc: { sessionVersion: 1 } }, { session });
        if (updated) await revokeAllSessions(used.user, "password_changed", session);
        return updated;
      });
      if (!user) throw invalidLink();
      mailer.send("password_changed", user.email);
      return user;
    },

    async changePassword(auth, { currentPassword, password }) {
      const user = await User.findById(auth.user.id).select("+passwordHash");
      if (!user?.passwordHash) {
        throw new AppError(409, "PASSWORD_NOT_SET", "This account has no password yet. Request a password link by email to set one.");
      }
      if (!(await passwords.verify(user.passwordHash, currentPassword)).correct) throw invalidCredentials("wrong_password");
      await passwords.assertAcceptable(password, user);
      const passwordHash = await passwords.hash(password);
      await transaction(async (session) => {
        const result = await User.updateOne({
          _id: user.id, status: accountStatus.active, passwordHash: user.passwordHash,
          sessionVersion: versionFilter(auth.user.sessionVersion),
        }, { $set: { passwordHash, passwordChangedAt: new Date() }, $inc: { sessionVersion: 1 } }, { session });
        if (result.modifiedCount !== 1) throw authRequired();
        await AuthToken.deleteOne({ user: user.id, purpose: "reset_password" }, { session });
        await revokeAllSessions(user.id, "password_changed", session);
      });
      mailer.send("password_changed", user.email);
    },

    async logoutAll(auth) {
      await transaction(async (session) => {
        const result = await User.updateOne({
          _id: auth.user.id, sessionVersion: versionFilter(auth.user.sessionVersion),
        }, { $inc: { sessionVersion: 1 } }, { session });
        if (result.modifiedCount !== 1) throw authRequired();
        await revokeAllSessions(auth.user.id, "signed_out_everywhere", session);
      });
    },

    async updateProfile(userId, { phone, ...changes }) {
      const user = await User.findOneAndUpdate({ _id: userId, status: accountStatus.active }, {
        $set: { ...changes, ...(phone && { phone }) }, ...(phone === null && { $unset: { phone: 1 } }),
      }, { returnDocument: "after", runValidators: true });
      if (!user) throw authRequired();
      return user;
    },

    // Finds or creates the customer behind a confirmed Google identity. A matching email alone never
    // opens an existing account: its owner signs in first and then links Google.
    async googleLogin({ subject, email, name, picture }, device) {
      let user = await User.findOne({ googleId: subject }).select("+sessionVersion");
      const created = !user;
      if (created) {
        const now = new Date();
        const imageUrl = /^https:\/\/[^\s\\]{1,2000}$/.test(picture ?? "") ? picture : undefined;
        try {
          user = await User.create({
            email, googleId: subject, imageUrl, name: name?.trim().slice(0, 100) || email.split("@")[0],
            emailVerifiedAt: now, status: accountStatus.active, role: roles.customer,
          });
        } catch (error) {
          if (error.code !== 11000) throw error;
          throw refuse("email_in_use", new AppError(409, "GOOGLE_ACCOUNT_EXISTS", "This email already has a FOODBOX account. Sign in with your password, then link Google under Account security."));
        }
      }
      if (user.status !== accountStatus.active) throw Object.assign(refuse("account_closed", new AppError(403, "FORBIDDEN", "This account cannot sign in.")), { userId: user.id });
      await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
      return { ...await startSession(config, user, { device, method: "google" }), created };
    },

    async linkGoogle(auth, { subject }) {
      try {
        const result = await User.updateOne({
          _id: auth.user.id, status: accountStatus.active, role: roles.customer, googleId: { $exists: false },
        }, { $set: { googleId: subject } });
        if (result.modifiedCount !== 1) throw new AppError(409, "GOOGLE_ALREADY_LINKED", "A Google account is already linked.");
      } catch (error) {
        if (error.code !== 11000) throw error;
        throw new AppError(409, "GOOGLE_ALREADY_LINKED", "That Google account belongs to another FOODBOX account.");
      }
      mailer.send("google_linked", auth.user.email);
    },
  };
}
