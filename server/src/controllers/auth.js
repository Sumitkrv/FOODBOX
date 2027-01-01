import { userProfile } from "../services/auth-accounts.js";
import { clearAttempts } from "../services/auth-limits.js";
import { listSessions, logoutSession, resolveSession, revokeSession, rotateSession } from "../services/auth-sessions.js";
import { mergeStoredGuestCart } from "../services/cart.js";
import { readGoogleState, signGoogleState } from "../utils/auth-crypto.js";
import { deviceLabel } from "../utils/device.js";
import { AppError } from "../utils/app-error.js";
import { sendData } from "../utils/response.js";

const accepted = {
  verification: "If this email can be verified, you will receive a verification link.",
  recovery: "If an eligible account exists, password reset instructions will be sent.",
};
const googleMinutes = 10;
// Codes that the sign-in and security pages can explain. Anything else becomes the general one.
const googleErrors = {
  GOOGLE_ACCOUNT_EXISTS: "account_exists", GOOGLE_EMAIL_UNVERIFIED: "email_unverified",
  GOOGLE_ALREADY_LINKED: "already_linked", GOOGLE_UNAVAILABLE: "unavailable",
};
const device = (req) => deviceLabel(req.get("User-Agent"));

export function authController(config, { accounts, cookies, google, emailAvailable }) {
  const requireGoogle = () => {
    if (!google) throw new AppError(503, "GOOGLE_UNAVAILABLE", "Google sign-in is not set up.");
  };

  async function openSession(req, res, session) {
    const guest = cookies.guest(req);
    const cartMerge = await mergeStoredGuestCart(guest, session.user.id);
    await cookies.setSession(res, session);
    if (guest) cookies.clearGuest(res);
    return cartMerge;
  }

  async function beginGoogle(req, res, extra) {
    const { url, checks } = await google.begin();
    cookies.setGoogleState(res, await signGoogleState(config, { ...checks, ...extra }, googleMinutes * 60), googleMinutes);
    return url;
  }

  return {
    options(req, res) {
      sendData(res, { google: Boolean(google), email: emailAvailable });
    },
    csrf(req, res) {
      sendData(res, { csrfToken: cookies.issueCsrf(req, res) });
    },
    async register(req, res) {
      const user = await accounts.register(res.locals.body, cookies.signupBrowser(req, res));
      if (user) await req.securityEvent("ACCOUNT_REGISTERED", { user: user.id });
      sendData(res.status(202), { message: accepted.verification });
    },
    async login(req, res) {
      let session;
      try {
        session = await accounts.login(res.locals.body, device(req));
      } catch (error) {
        if (error.reason) await req.securityEvent("LOGIN_FAILED", { user: error.userId, detail: error.reason });
        throw error;
      }
      await clearAttempts(res);
      const cartMerge = await openSession(req, res, session);
      await req.securityEvent("LOGIN_SUCCEEDED", { user: session.user.id, detail: "password" });
      sendData(res, { user: userProfile(session.user), ...(cartMerge && { cartMerge }) });
    },
    async refresh(req, res) {
      let session;
      try {
        session = await rotateSession(cookies.refresh(req));
        if (session.reused) {
          await req.securityEvent("REFRESH_TOKEN_REUSED", { user: session.reused.user });
          throw new AppError(401, "SESSION_REVOKED", "This device session was ended for your security. Sign in again.");
        }
      } catch (error) {
        // Without this, a browser holding dead cookies is treated as signed in and its guest cart stays closed.
        if (error.status === 401) cookies.clearSession(res);
        throw error;
      }
      await cookies.setSession(res, session);
      sendData(res, { user: userProfile(session.user) });
    },
    async logout(req, res) {
      const ended = await logoutSession(cookies.refresh(req), await cookies.claims(req));
      if (ended) await req.securityEvent("LOGGED_OUT", { user: ended.user });
      cookies.clearSession(res);
      sendData(res, { message: "Signed out." });
    },
    async logoutAll(req, res) {
      await accounts.logoutAll(req.auth);
      await req.securityEvent("ALL_SESSIONS_REVOKED", { user: req.auth.user.id });
      cookies.clearSession(res);
      sendData(res, { message: "Signed out on all devices." });
    },
    me(req, res) {
      sendData(res, { user: userProfile(req.auth.user) });
    },
    async updateMe(req, res) {
      const user = await accounts.updateProfile(req.auth.user.id, res.locals.body);
      await req.securityEvent("PROFILE_UPDATED", { user: user.id, detail: Object.keys(res.locals.body).join(",") });
      sendData(res, { user: userProfile(user) });
    },
    async sessions(req, res) {
      sendData(res, await listSessions(req.auth));
    },
    async revokeSession(req, res) {
      const { sessionId } = res.locals.params;
      await revokeSession(req.auth.user.id, sessionId);
      await req.securityEvent("SESSION_REVOKED", { user: req.auth.user.id });
      if (req.auth.record.id === sessionId) cookies.clearSession(res);
      sendData(res, { message: "The device was signed out." });
    },
    async resendVerification(req, res) {
      await accounts.sendLink(res.locals.body.email, "verify_email");
      sendData(res.status(202), { message: accepted.verification });
    },
    async verifyEmail(req, res) {
      const user = await accounts.verifyEmail(res.locals.body, cookies.signupBrowser(req));
      cookies.clearSignupBrowser(res);
      await req.securityEvent("EMAIL_VERIFIED", { user: user.id });
      sendData(res, { message: "Email verified. You can sign in now." });
    },
    async forgotPassword(req, res) {
      const user = await accounts.sendLink(res.locals.body.email, "reset_password");
      await req.securityEvent("PASSWORD_RESET_REQUESTED", { user: user?.id, detail: user ? undefined : "unknown_account" });
      sendData(res.status(202), { message: accepted.recovery });
    },
    async resetPassword(req, res) {
      const user = await accounts.resetPassword(res.locals.body);
      await req.securityEvent("PASSWORD_CHANGED", { user: user.id, detail: "reset_link" });
      sendData(res, { message: "Password updated. Sign in with your new password." });
    },
    async changePassword(req, res) {
      await accounts.changePassword(req.auth, res.locals.body);
      await req.securityEvent("PASSWORD_CHANGED", { user: req.auth.user.id, detail: "signed_in" });
      cookies.clearSession(res);
      sendData(res, { message: "Password updated. Sign in again on your devices." });
    },

    async googleStart(req, res) {
      requireGoogle();
      try {
        res.redirect(303, await beginGoogle(req, res, { next: res.locals.query.next }));
      } catch (error) {
        if (error.code !== "GOOGLE_UNAVAILABLE") throw error;
        res.redirect(303, `${config.appOrigin}/login?google=unavailable`);
      }
    },
    async googleLink(req, res) {
      requireGoogle();
      if (req.auth.user.googleId) throw new AppError(409, "GOOGLE_ALREADY_LINKED", "A Google account is already linked.");
      sendData(res, { url: await beginGoogle(req, res, { link: { sub: req.auth.user.id, sid: req.auth.record.id } }) });
    },
    // The browser arrives here from Google, so every outcome is a redirect to a page of the website.
    async googleCallback(req, res) {
      requireGoogle();
      const state = await readGoogleState(config, cookies.googleState(req));
      cookies.clearGoogleState(res);
      const page = state?.link ? "/dashboard/security" : "/login";
      try {
        if (!state) throw new AppError(401, "GOOGLE_REJECTED", "Google sign-in expired. Try again.");
        const identity = await google.complete(new URL(req.originalUrl, config.appOrigin).search, state);
        if (state.link) {
          const auth = await resolveSession(state.link);
          if (!auth) throw new AppError(401, "AUTH_REQUIRED", "Sign in to continue.");
          await accounts.linkGoogle(auth, identity);
          await req.securityEvent("GOOGLE_LINKED", { user: auth.user.id });
          return res.redirect(303, `${config.appOrigin}${page}?google=linked`);
        }
        const session = await accounts.googleLogin(identity, device(req));
        await openSession(req, res, session);
        if (session.created) await req.securityEvent("ACCOUNT_REGISTERED", { user: session.user.id, detail: "google" });
        await req.securityEvent("LOGIN_SUCCEEDED", { user: session.user.id, detail: "google" });
        res.redirect(303, `${config.appOrigin}${state.next ?? "/dashboard"}`);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        await req.securityEvent("GOOGLE_LOGIN_FAILED", { user: error.userId, detail: error.reason ?? error.code });
        res.redirect(303, `${config.appOrigin}${page}?google=${googleErrors[error.code] ?? "failed"}`);
      }
    },
  };
}
