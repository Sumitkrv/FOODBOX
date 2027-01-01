import { roles } from "../models/user.js";
import { authRequired, resolveSession } from "../services/auth-sessions.js";
import { AppError } from "../utils/app-error.js";
import { isOpaqueToken, keyedDigest, matchesToken, opaqueToken, readAccess, signAccess, tokenDigest } from "../utils/auth-crypto.js";

export function authCookies(config) {
  const secure = config.environment === "production";
  const prefix = secure ? "__Host-foodbox-" : "foodbox-";
  const names = { access: `${prefix}at`, refresh: `${prefix}rt`, csrf: `${prefix}csrf` };
  const guest = `${prefix}cart`;
  const google = `${prefix}google`;
  const signup = `${prefix}signup`;
  const options = { httpOnly: true, secure, sameSite: "lax", path: "/" };
  const origins = new Set(config.corsOrigins);

  function csrfValue(seed, refresh) {
    const binding = isOpaqueToken(refresh) ? tokenDigest(refresh) : "anonymous";
    return keyedDigest(config.authSecret, "csrf", `${seed}:${binding}`);
  }

  return {
    refresh(req) {
      return req.cookies[names.refresh];
    },
    hasSession(req) {
      return Boolean(req.cookies[names.access] || req.cookies[names.refresh]);
    },
    // Only read. Since Phase 7 a guest cart lives in the browser, and this cookie names an older one.
    guest(req) {
      const token = req.cookies[guest];
      return isOpaqueToken(token) ? token : null;
    },
    clearGuest(res) {
      res.clearCookie(guest, options);
    },
    claims(req) {
      return readAccess(config, req.cookies[names.access]);
    },
    // Without "remember me" the cookies have no expiry date and end with the browser session.
    // The database record and the access token carry the real limits in both cases.
    async setSession(res, { record, token }) {
      const access = await signAccess(config, record);
      const lifetime = (milliseconds) => record.remember ? { maxAge: Math.max(0, milliseconds) } : {};
      res.cookie(names.access, access, { ...options, ...lifetime(config.accessTokenTtlSeconds * 1000) });
      res.cookie(names.refresh, token, { ...options, ...lifetime(record.expiresAt.getTime() - Date.now()) });
    },
    // Marks the browser that registered. With `res` it creates the mark when there is none yet.
    signupBrowser(req, res) {
      const token = req.cookies[signup];
      if (isOpaqueToken(token) || !res) return token;
      const value = opaqueToken();
      res.cookie(signup, value, { ...options, maxAge: 86_400_000 });
      return value;
    },
    clearSignupBrowser(res) {
      res.clearCookie(signup, options);
    },
    // "Lax" still sends this cookie when Google redirects the browser back.
    googleState(req) {
      return req.cookies[google];
    },
    setGoogleState(res, value, minutes) {
      res.cookie(google, value, { ...options, maxAge: minutes * 60_000 });
    },
    clearGoogleState(res) {
      res.clearCookie(google, options);
    },
    clearSession(res) {
      for (const name of Object.values(names)) res.clearCookie(name, options);
    },
    issueCsrf(req, res) {
      let seed = req.cookies[names.csrf];
      if (!isOpaqueToken(seed)) {
        seed = opaqueToken();
        res.cookie(names.csrf, seed, { ...options, maxAge: 30 * 86_400_000 });
      }
      return csrfValue(seed, req.cookies[names.refresh]);
    },
    csrf(req, res, next) {
      if (!origins.has(req.get("Origin"))) {
        throw new AppError(403, "ORIGIN_FORBIDDEN", "The browser origin is not allowed.");
      }
      const seed = req.cookies[names.csrf];
      if (!isOpaqueToken(seed) ||
        !matchesToken(req.get("X-CSRF-Token"), csrfValue(seed, req.cookies[names.refresh]))) {
        throw new AppError(403, "INVALID_CSRF", "Refresh the form and try again.");
      }
      next();
    },
  };
}

export function authenticate(cookies) {
  return async (req, res, next) => {
    const auth = await resolveSession(await cookies.claims(req));
    if (!auth) throw authRequired();
    req.auth = auth;
    next();
  };
}

/** For routes that serve guests too. A session that ended is still refused, so nobody becomes a guest by surprise. */
export function optionalSession(cookies) {
  const required = authenticate(cookies);
  return (req, res, next) => cookies.hasSession(req) ? required(req, res, next) : next();
}

// Takes the roles that may pass. Uses the role stored now, never one from a token or the request.
export function requireRole(...allowed) {
  if (!allowed.length || allowed.some((role) => !Object.values(roles).includes(role))) {
    throw new Error("requireRole needs at least one known role.");
  }
  return async (req, res, next) => {
    if (!req.auth) throw authRequired();
    if (!allowed.includes(req.auth.user.role)) {
      await req.securityEvent?.("ACCESS_DENIED", { user: req.auth.user.id, detail: "role" });
      throw new AppError(403, "FORBIDDEN", "You do not have access to this resource.");
    }
    next();
  };
}

// Adds the owner to the database query. Another user's record looks the same as a missing one.
export function requireOwnership(Model, field, selection) {
  return async (req, res, next) => {
    if (!req.auth) throw authRequired();
    const resource = await Model.findOne({ [field]: res.locals.params.id, user: req.auth.user.id }).select(selection).lean();
    if (!resource) throw new AppError(404, "NOT_FOUND", "The requested resource was not found.");
    res.locals.ownedResource = resource;
    next();
  };
}
