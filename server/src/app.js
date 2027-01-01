import express from "express";
import cookieParser from "cookie-parser";
import { isDatabaseConnected, isDatabaseReady } from "./config/database.js";
import { createLogger } from "./config/logger.js";
import { authCookies, authenticate } from "./middleware/auth.js";
import { errorHandler, notFound } from "./middleware/error-handler.js";
import { jsonOnly } from "./middleware/json-only.js";
import { requestLog } from "./middleware/request-log.js";
import { requireDatabase } from "./middleware/require-database.js";
import { apiRateLimit, browserCors, securityHeaders } from "./middleware/security.js";
import { catalogRoutes, quoteRoutes } from "./routes/catalog.js";
import { deliveryRoutes } from "./routes/delivery.js";
import { docsRoutes } from "./routes/docs.js";
import { publicEngagementRoutes } from "./routes/engagement.js";
import { healthRoutes } from "./routes/health.js";
import { webhookRoutes } from "./routes/payments.js";
import { boxQuoteRoutes, menuRoutes } from "./routes/subscriptions.js";
import { accountAuthRoutes } from "./routes/account.js";
import { authRoutes } from "./routes/auth.js";
import { privateRoutes } from "./routes/private.js";
import { accountService } from "./services/auth-accounts.js";
import { accountMailer, createAuthMailer } from "./services/auth-mail.js";
import { catalog } from "./services/catalog.js";
import { createGoogleIdentity } from "./services/google-identity.js";
import { createMediaProvider } from "./services/media.js";
import { createPasswords } from "./services/passwords.js";
import { createPaymentProvider } from "./services/razorpay-provider.js";
import { createSecurityEvents } from "./services/security-events.js";
import { AppError } from "./utils/app-error.js";

export function createApp(config, dependencies = {}) {
  const {
    logger = createLogger(config),
    catalogService = catalog,
    databaseConnected = isDatabaseConnected,
    databaseReady = isDatabaseReady,
    sendMail = createAuthMailer(config, { logger }),
    google = createGoogleIdentity(config),
    passwords = createPasswords(config, { logger }),
    limitScale,
    media = createMediaProvider(config),
    // Tests pass their own `paymentFetch`, so that no request ever reaches the real gateway.
    paymentFetch,
    payments = createPaymentProvider(config, paymentFetch && { fetch: paymentFetch }),
  } = dependencies;

  const app = express();
  app.set("env", config.environment);
  app.disable("x-powered-by");
  app.disable("etag");
  app.set("trust proxy", config.trustProxyHops);
  app.set("query parser", "simple");
  app.use(requestLog(logger));
  app.use(securityHeaders(config));
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // The interactive reference is a development tool and is not served in production.
  if (config.environment !== "production") app.use("/api", docsRoutes());
  app.use("/api/v1", browserCors(config.corsOrigins));
  app.use("/api/v1/health", healthRoutes(databaseReady));
  // Before the JSON parser: the signature of a webhook is made over the bytes as they arrive.
  app.use("/api/v1/payments/razorpay/webhook", webhookRoutes(payments, requireDatabase(databaseConnected), logger, { limitScale, config }));
  app.use("/api/v1", apiRateLimit(config), jsonOnly, express.json({
    limit: "32kb",
    // Catalogue forms, support attachments, and whole carts are larger. Their routes parse them after the role check or the rate limit.
    type: (req) => !/^\/(?:admin\/(?:products|categories|ingredients|recipes|add-ons|suppliers|reviews)(?:\/|$)|support\/tickets\/[^/]+\/attachments(?:\/|$)|cart\/(?:preview|merge)\/?$)/i.test(req.path) && req.is("application/json"),
  }));
  app.use("/api/v1", catalogRoutes(catalogService, databaseConnected, { limitScale }));
  app.use("/api/v1", publicEngagementRoutes(requireDatabase(databaseConnected), { limitScale }));
  app.use("/api/v1/delivery", deliveryRoutes(config, requireDatabase(databaseConnected), { limitScale }));
  app.use("/api/v1", menuRoutes(requireDatabase(databaseConnected), config, payments, { limitScale }));
  if (config.authSecret) {
    const cookies = authCookies(config);
    const verify = authenticate(cookies);
    const database = requireDatabase(databaseConnected);
    const recordEvent = createSecurityEvents(config, logger);
    const mailer = accountMailer(sendMail, { appOrigin: config.appOrigin, logger });
    const accounts = accountService(config, { mailer, passwords });
    app.use("/api/v1", cookieParser(), (req, res, next) => {
      req.securityEvent = (type, event) => recordEvent(type, { requestId: res.locals.requestId, ip: req.ip, ...event });
      next();
    });
    app.use("/api/v1/auth", database, authRoutes(config, { accounts, cookies, google, emailAvailable: mailer.available }, verify, { limitScale }));
    app.use("/api/v1/auth", database, accountAuthRoutes(cookies, config, { passwords, mailer, limitScale }, verify));
    app.use("/api/v1", quoteRoutes(catalogService, cookies, database, { limitScale }));
    app.use("/api/v1", boxQuoteRoutes(config, cookies, database, { limitScale }));
    app.use("/api/v1", privateRoutes(verify, database, cookies, { media, logger, accounts, payments, passwords }, config, { limitScale }));
  } else {
    app.use(["/api/v1/auth", "/api/v1/admin", "/api/v1/me", "/api/v1/users", "/api/v1/orders", "/api/v1/cart", "/api/v1/subscriptions", "/api/v1/wishlist", "/api/v1/checkout", "/api/v1/payments", "/api/v1/support", "/api/v1/reviews"], (req, res, next) => {
      next(new AppError(503, "AUTH_UNAVAILABLE", "Account services are unavailable."));
    });
  }
  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
