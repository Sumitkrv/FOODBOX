import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { attachStaffContext, requirePermission } from "../middleware/staff-auth.js";
import { validate } from "../middleware/validate.js";
import { Order, Subscription, User } from "../models/index.js";
import { roles } from "../models/user.js";
import { authController } from "../controllers/auth.js";
import { submitReview } from "../services/reviews.js";
import { sendData } from "../utils/response.js";
import { reviewBody } from "../validators/admin-catalog.js";
import { profileUpdate } from "../validators/auth.js";
import { slugParams } from "../validators/catalog.js";
import { accountMeRoutes } from "./account.js";
import { adminCatalogRoutes } from "./admin-catalog.js";
import { adminOpsRoutes } from "./admin-ops.js";
import { checkoutRoutes } from "./checkout.js";
import { addressRoutes, deliveryAdminRoutes } from "./delivery.js";
import { deliveryAgentRoutes, dispatchAdminRoutes, orderTrackingRoutes } from "./delivery-ops.js";
import { adminEngagementRoutes, customerEngagementRoutes } from "./engagement.js";
import { inventoryRoutes } from "./inventory.js";
import { commerceAdminRoutes, commerceRoutes } from "./commerce.js";
import { adminOrderRoutes, customerOrderRoutes } from "./orders.js";
import { adminPaymentRoutes, customerPaymentRoutes } from "./payments.js";
import { subscriptionAdminRoutes, subscriptionRoutes } from "./subscriptions.js";

const staffOnly = requireRole(roles.admin);

const readOrWrite = (readPerm, writePerm) => (req, res, next) => (
  requirePermission(["GET", "HEAD"].includes(req.method) ? readPerm : writePerm)(req, res, next)
);

const fullPath = (req) => `${req.baseUrl}${req.path}`;

const catalogueGuard = (req, res, next) => {
  if (["GET", "HEAD"].includes(req.method)) return requirePermission("catalogue.read")(req, res, next);
  if (/\/products\/[^/]+\/(publish|unpublish)\/?$/i.test(fullPath(req))) return requirePermission("catalogue.publish")(req, res, next);
  return requirePermission("catalogue.write")(req, res, next);
};

const orderGuard = (req, res, next) => {
  const path = fullPath(req);
  // Dispatch routes under /orders/:number/* are authorized by dispatchGuard below.
  if (/\/(assign-delivery|reassign-delivery|resolve-delivery-exception)\/?$/i.test(path)) return next();
  if (["GET", "HEAD"].includes(req.method)) return requirePermission("orders.read")(req, res, next);
  if (/\/issue-inventory\/?$/i.test(path)) return requirePermission("inventory.issue")(req, res, next);
  if (/\/cancel\/?$/i.test(path)) return requirePermission("orders.cancel")(req, res, next);
  if (/\/cod-collection\/?$/i.test(path)) return requirePermission("payments.reconcile")(req, res, next);
  return requirePermission("orders.write")(req, res, next);
};

const paymentGuard = (req, res, next) => {
  if (["GET", "HEAD"].includes(req.method)) return requirePermission("payments.read")(req, res, next);
  if (/\/refunds\/?$/i.test(fullPath(req))) return requirePermission("refunds.create")(req, res, next);
  return requirePermission("payments.reconcile")(req, res, next);
};

const dispatchGuard = (req, res, next) => {
  const isRead = ["GET", "HEAD"].includes(req.method);
  const path = fullPath(req);
  if (/\/cash-handovers(\/|$)/i.test(path)) return requirePermission(isRead ? "delivery.read" : "cash.reconcile")(req, res, next);
  if (/\/(assign-delivery|reassign-delivery)\/?$/i.test(path)) return requirePermission("delivery.assign")(req, res, next);
  return requirePermission(isRead ? "delivery.read" : "delivery.manage")(req, res, next);
};

export function privateRoutes(authenticate, database, cookies, services, config, options) {
  const router = Router();
  const protectedRoute = [database, authenticate];
  const account = authController(config, { accounts: services.accounts, cookies });
  router.get("/me", ...protectedRoute, account.me);
  router.patch("/users/me", ...protectedRoute, cookies.csrf, validate("body", profileUpdate), account.updateMe);
  router.use("/users/me", ...protectedRoute, accountMeRoutes(cookies, config, options));
  router.use("/users/me/addresses", ...protectedRoute, addressRoutes(cookies));
  const payments = { ...options, provider: services.payments };
  router.use("/checkout", ...protectedRoute, checkoutRoutes(cookies, config, payments));
  router.use("/payments", ...protectedRoute, customerPaymentRoutes(cookies, config, payments));
  router.use(commerceRoutes(cookies, authenticate, database, options));

  router.use("/orders", ...protectedRoute, orderTrackingRoutes(cookies, config));
  router.use("/orders", ...protectedRoute, customerOrderRoutes(cookies, config, payments));
  router.use("/delivery-agent", ...protectedRoute, deliveryAgentRoutes(cookies, config, options));
  router.use("/subscriptions", ...protectedRoute, subscriptionRoutes(cookies, config, payments));
  router.use(customerEngagementRoutes(cookies, config, protectedRoute, options));
  router.post("/products/:slug/reviews", ...protectedRoute, cookies.csrf, validate("params", slugParams),
    validate("body", reviewBody), async (req, res) => {
      sendData(res.status(201), await submitReview(req.auth.user.id, res.locals.params.slug, res.locals.body));
    });

  const admin = Router();
  admin.use(...protectedRoute, staffOnly, attachStaffContext());
  admin.use(adminOpsRoutes(cookies, config, { passwords: services.passwords }));
  admin.use(adminEngagementRoutes(cookies, config));
  admin.use("/inventory", readOrWrite("inventory.read", "inventory.write"), inventoryRoutes(cookies));
  admin.use("/orders", orderGuard, adminOrderRoutes(cookies, config));
  admin.use("/payments", paymentGuard, adminPaymentRoutes(cookies, payments));
  admin.use(["/delivery-agents", "/dispatch", "/cash-handovers", "/orders/:number/assign-delivery", "/orders/:number/reassign-delivery", "/orders/:number/resolve-delivery-exception"], dispatchGuard);
  admin.use(dispatchAdminRoutes(cookies));
  admin.use(["/coupons", "/coupons/preview", "/coupons/:id"], readOrWrite("coupons.read", "coupons.write"));
  admin.use(commerceAdminRoutes(cookies));
  admin.use(["/delivery-zones", "/delivery-slots", "/delivery-slots/generate"], readOrWrite("delivery.read", "delivery.manage"));
  admin.use(deliveryAdminRoutes(cookies));
  admin.use(["/weekly-menus", "/box-plans", "/subscriptions"], readOrWrite("subscriptions.read", "subscriptions.write"));
  admin.use(subscriptionAdminRoutes(cookies, config, payments));
  admin.use(["/products", "/categories", "/ingredients", "/recipes", "/add-ons", "/suppliers", "/media"], catalogueGuard);
  admin.use("/reviews", requirePermission("reviews.moderate"));
  admin.use(adminCatalogRoutes(cookies, services, config));
  admin.get(["/", "/overview"], requirePermission("dashboard.read"), async (req, res) => {
    const [customers, orders, activeSubscriptions] = await Promise.all([
      User.countDocuments({ role: roles.customer }),
      Order.countDocuments(),
      Subscription.countDocuments({ status: "ACTIVE" }),
    ]);
    sendData(res, { customers, orders, activeSubscriptions });
  });
  router.use("/admin", admin);
  return router;
}
