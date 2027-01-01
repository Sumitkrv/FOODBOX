import { AuthAttempt } from "../models/auth-attempt.js";
import { keyedDigest } from "../utils/auth-crypto.js";
import { AppError } from "../utils/app-error.js";

const quarterHour = 15 * 60_000;
const hour = 60 * 60_000;

// Per client address. Counted in each API process, so several copies allow several times as many.
export const addressLimits = {
  register: [20, quarterHour], login: [30, quarterHour], refresh: [120, quarterHour], emailLink: [20, quarterHour],
  verify: [30, quarterHour], reset: [20, quarterHour], change: [20, quarterHour], google: [30, quarterHour],
};
// Per account. Stored in MongoDB, so every API copy shares them. One attacker's address reaches
// `loginHere` long before `login`, and so cannot lock the owner out from a different address.
export const accountLimits = { email: [6, hour], loginHere: [10, quarterHour], login: [100, quarterHour], change: [8, quarterHour] };

const minutes = (window) => window === hour ? "hour" : `${window / 60_000} minutes`;
export function limitText({ address, account = [] }) {
  return [
    ...(address ? [`${addressLimits[address][0]} per ${minutes(addressLimits[address][1])} per address`] : []),
    ...account.map((name) => `${accountLimits[name][0]} per ${minutes(accountLimits[name][1])} per account${name === "loginHere" ? " and address" : ""}`),
  ].join("; ");
}

export function accountLimit(config, scope, identify = (req, res) => res.locals.body.email) {
  const [limit, windowMs] = accountLimits[scope];
  return async (req, res, next) => {
    const now = Date.now();
    const bucket = Math.floor(now / windowMs);
    const account = keyedDigest(config.authSecret, `attempt:${scope}`, `${identify(req, res)}${scope === "loginHere" ? `|${req.ip}` : ""}`);
    const id = `${scope}:${bucket}:${account}`;
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 1) * windowMs) } };
    let attempt;
    try {
      attempt = await AuthAttempt.findByIdAndUpdate(id, update, { upsert: true, returnDocument: "after" });
    } catch (error) {
      if (error.code !== 11000) throw error;
      attempt = await AuthAttempt.findByIdAndUpdate(id, update, { returnDocument: "after" });
    }
    if (attempt && attempt.count <= limit) {
      (res.locals.attempts ??= []).push(id);
      return next();
    }
    res.setHeader("Retry-After", Math.ceil(((bucket + 1) * windowMs - now) / 1000));
    throw new AppError(429, "RATE_LIMITED", "Too many attempts. Try again later.");
  };
}

export const clearAttempts = (res) => AuthAttempt.deleteMany({ _id: { $in: res.locals.attempts ?? [] } });
