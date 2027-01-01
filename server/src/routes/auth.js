import { Router } from "express";
import { authController } from "../controllers/auth.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { accountLimit, addressLimits } from "../services/auth-limits.js";
import { authRequired } from "../services/auth-sessions.js";
import * as forms from "../validators/auth.js";

const body = (schema) => validate("body", schema);

export function authRoutes(config, services, authenticate, { limitScale = 1 } = {}) {
  const router = Router();
  const { cookies } = services;
  const controller = authController(config, services);
  const limits = Object.fromEntries(Object.entries(addressLimits).map(([name, [limit, window]]) => [name, ipRateLimit(limit * limitScale, window)]));
  const emailLimit = accountLimit(config, "email");

  router.get("/options", controller.options);
  router.get("/csrf", controller.csrf);
  router.get("/me", authenticate, controller.me);
  router.post("/register", limits.register, cookies.csrf, body(forms.register), emailLimit, controller.register);
  router.post("/login", limits.login, cookies.csrf, body(forms.login),
    accountLimit(config, "loginHere"), accountLimit(config, "login"), controller.login);
  // Every signed-out page load probes this route. Answer before the limiter so that
  // browsing cannot use up the attempts of everyone sharing an IP address.
  router.post("/refresh", (req, res, next) => next(cookies.refresh(req) ? undefined : authRequired()), limits.refresh, cookies.csrf, controller.refresh);
  router.post("/logout", cookies.csrf, controller.logout);
  router.post("/logout-all", cookies.csrf, authenticate, controller.logoutAll);
  router.get("/sessions", authenticate, controller.sessions);
  router.delete("/sessions/:sessionId", cookies.csrf, authenticate, validate("params", forms.sessionParams), controller.revokeSession);

  router.post("/resend-verification", limits.emailLink, cookies.csrf, body(forms.emailRequest), emailLimit, controller.resendVerification);
  router.post("/verify-email", limits.verify, cookies.csrf, body(forms.emailVerification), controller.verifyEmail);
  router.post("/forgot-password", limits.emailLink, cookies.csrf, body(forms.emailRequest), emailLimit, controller.forgotPassword);
  router.post("/reset-password", limits.reset, cookies.csrf, body(forms.passwordReset), controller.resetPassword);
  router.post("/change-password", limits.change, cookies.csrf, authenticate,
    body(forms.passwordChange), accountLimit(config, "change", (req) => req.auth.user.email), controller.changePassword);

  router.get("/google", limits.google, validate("query", forms.googleStart), controller.googleStart);
  router.get("/google/callback", limits.google, controller.googleCallback);
  router.post("/google/link", limits.google, cookies.csrf, authenticate, controller.googleLink);
  return router;
}
