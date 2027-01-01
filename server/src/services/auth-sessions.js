import mongoose from "mongoose";
import { Session, User } from "../models/index.js";
import { tokenHistoryLimit } from "../models/session.js";
import { accountStatus } from "../models/user.js";
import { isOpaqueToken, opaqueToken, tokenDigest } from "../utils/auth-crypto.js";
import { AppError } from "../utils/app-error.js";

const day = 86_400_000;
// Two tabs can send the same token at nearly the same moment. Only a later repeat counts as theft.
export const reuseGraceMs = 10_000;

export const transaction = (work) => mongoose.connection.transaction(work, {
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" },
});

export function authRequired() {
  return new AppError(401, "AUTH_REQUIRED", "Sign in to continue.");
}

// Every check uses the current account, so a suspension or password change applies at once.
function isActive(session, user, now = new Date()) {
  return Boolean(session && user && user.status === accountStatus.active && user.emailVerifiedAt && !session.revokedAt &&
    session.expiresAt > now && session.sessionVersion === (user.sessionVersion ?? 0));
}

export async function startSession(config, user, { remember = false, device, method = "password" } = {}) {
  const now = new Date();
  const token = opaqueToken();
  const record = await Session.create({
    user: user.id, tokenDigest: tokenDigest(token), sessionVersion: user.sessionVersion ?? 0, remember, method, device,
    lastUsedAt: now, expiresAt: new Date(+now + (remember ? config.rememberTtlDays : config.sessionTtlDays) * day),
  });
  return { record, token, user };
}

export async function resolveSession(claims) {
  if (!claims) return null;
  const [record, user] = await Promise.all([
    Session.findOne({ _id: claims.sid, user: claims.sub, revokedAt: null }),
    User.findById(claims.sub).select("+sessionVersion"),
  ]);
  return isActive(record, user) ? { record, user } : null;
}

// The update only matches while the presented token is still the current one, so of several
// simultaneous requests exactly one receives a new token.
export async function rotateSession(token) {
  if (!isOpaqueToken(token)) throw authRequired();
  const digest = tokenDigest(token);
  const now = new Date();
  const current = await Session.findOne({ tokenDigest: digest });
  if (current) {
    const user = await User.findById(current.user).select("+sessionVersion");
    if (!isActive(current, user, now)) throw authRequired();
    const replacement = opaqueToken();
    const record = await Session.findOneAndUpdate({ _id: current._id, tokenDigest: digest, revokedAt: null }, {
      $set: { tokenDigest: tokenDigest(replacement), rotatedAt: now, lastUsedAt: now },
      $inc: { generation: 1 },
      $push: { previousDigests: { $each: [digest], $slice: -tokenHistoryLimit } },
    }, { returnDocument: "after" });
    if (record) return { record, token: replacement, user };
  }

  const replayed = await Session.findOne({ previousDigests: digest, revokedAt: null, expiresAt: { $gt: now } }).select("+previousDigests");
  if (!replayed) throw authRequired();
  if (replayed.previousDigests.at(-1) === digest && now - replayed.rotatedAt < reuseGraceMs) {
    throw new AppError(409, "SESSION_ROTATED", "This session was just renewed in another tab. Try again.");
  }
  await Session.updateOne({ _id: replayed._id, revokedAt: null }, { $set: { revokedAt: now, revokedReason: "token_reused" } });
  return { reused: replayed };
}

export async function logoutSession(token, claims) {
  const owner = [
    ...(isOpaqueToken(token) ? [{ tokenDigest: tokenDigest(token) }] : []),
    ...(claims ? [{ _id: claims.sid, user: claims.sub }] : []),
  ];
  if (!owner.length) return null;
  return Session.findOneAndUpdate({ $or: owner, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: "signed_out" } });
}

export async function revokeAllSessions(userId, revokedReason, session) {
  await Session.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason } }, { session });
}

export async function listSessions({ user, record }) {
  const sessions = await Session.find({
    user: user._id, revokedAt: null, expiresAt: { $gt: new Date() }, sessionVersion: user.sessionVersion ?? 0,
  }).sort({ lastUsedAt: -1 }).limit(50).lean();
  return sessions.map((session) => ({
    id: String(session._id), browser: session.device?.browser ?? null, system: session.device?.system ?? null,
    method: session.method, remember: session.remember, current: session._id.equals(record._id),
    createdAt: session.createdAt, lastUsedAt: session.lastUsedAt, expiresAt: session.expiresAt,
  }));
}

// The owner is part of the query, so another user's session looks the same as a missing one.
export async function revokeSession(userId, sessionId) {
  const revoked = await Session.findOneAndUpdate(
    { _id: sessionId, user: userId, revokedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { revokedAt: new Date(), revokedReason: "revoked_by_user" } },
  );
  if (!revoked) throw new AppError(404, "SESSION_NOT_FOUND", "This session was not found or has already ended.");
}
