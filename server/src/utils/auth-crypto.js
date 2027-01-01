import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const opaqueToken = () => randomBytes(32).toString("base64url");
export const tokenDigest = (value) => createHash("sha256").update(value).digest("hex");
export const isOpaqueToken = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
export const isObjectId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);

export function keyedDigest(key, purpose, value) {
  return createHmac("sha256", key).update(purpose).update("\0").update(value).digest("base64url");
}

export function matchesToken(value, expected) {
  return isOpaqueToken(value) && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}

// The type and audience keep one kind of token from being accepted as another.
const kinds = {
  access: { audience: "foodbox-web", typ: "at+jwt", requiredClaims: ["sub", "sid", "jti", "iat", "exp"] },
  google: { audience: "foodbox-google", typ: "google-state+jwt", requiredClaims: ["state", "nonce", "verifier", "iat", "exp"] },
};
const issuer = "foodbox-api";

function sign(config, kind, claims, seconds) {
  const { audience, typ } = kinds[kind];
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(config.authSecret);
}

async function read(config, kind, value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(value, config.authSecret, { issuer, algorithms: ["HS256"], ...kinds[kind] });
    return payload;
  } catch {
    return null;
  }
}

// Carries no role. Roles and account status are read from the database on every request.
export function signAccess(config, session) {
  return sign(config, "access", { sub: String(session.user), sid: String(session._id), jti: randomUUID() }, config.accessTokenTtlSeconds);
}

export async function readAccess(config, value) {
  const claims = await read(config, "access", value);
  return claims && isObjectId(claims.sub) && isObjectId(claims.sid) ? claims : null;
}

export const signGoogleState = (config, claims, seconds) => sign(config, "google", claims, seconds);
export const readGoogleState = (config, value) => read(config, "google", value);
