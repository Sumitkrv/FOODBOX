import { once } from "node:events";
import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase, isDatabaseReady, watchDatabase } from "./config/database.js";
import { createLogger } from "./config/logger.js";
import { createAuthMailer } from "./services/auth-mail.js";
import { startInventoryJobs } from "./services/inventory-jobs.js";
import { startOrderJobs } from "./services/order-jobs.js";
import { startPaymentJobs } from "./services/payment-reconciliation.js";
import { createPaymentProvider } from "./services/razorpay-provider.js";
import { startSubscriptionJobs } from "./services/subscription-jobs.js";

// Starts the API and returns a stop function. Signals and exit codes belong to server.js,
// so tests can start and stop the real server without adding process listeners.
export async function startServer(config, { logger = createLogger(config), shutdownMs = 10_000 } = {}) {
  let unwatch = () => {};
  let stopping;
  let server;
  try {
    if (config.mongoUri) {
      try {
        await connectDatabase(config, { logger });
      } catch (error) {
        if (error.code === "AUTH_REPLICA_SET_REQUIRED") throw error;
        logger.error({ errorType: error.name }, "MongoDB connection failed. Check the URI, database user, and network access.");
        throw new Error("Startup stopped because MongoDB is unavailable.", { cause: error });
      }
      logger.info("MongoDB connected");
      unwatch = watchDatabase(logger);
    } else {
      logger.warn("MongoDB is unconfigured. Set MONGODB_URI and MONGODB_DB_NAME to enable readiness and catalog routes.");
    }

    const sendMail = createAuthMailer(config, { logger });
    const databaseReady = async () => !stopping && isDatabaseReady();
    const payments = createPaymentProvider(config);
    server = createApp(config, { logger, sendMail, databaseReady, payments }).listen(config.port, config.host);
    await once(server, "listening");
    logger.info({ host: config.host, port: server.address().port, environment: config.environment }, "FOODBOX API listening");
    if (!config.checkout.tax) logger.warn("Checkout is closed. Set CHECKOUT_TAX_MODE to say how the shop's prices are taxed.");
    if (payments && !payments.canReceiveWebhooks) logger.warn("Razorpay webhooks are refused. Set RAZORPAY_WEBHOOK_SECRET to accept them.");
    const jobs = config.mongoUri && config.authSecret
      ? [
        startOrderJobs({ sendMail, appOrigin: config.appOrigin, logger }), startInventoryJobs({ logger, seconds: config.inventory.sweepSeconds, config }),
        // Also when new online payments are switched off: the ones that exist still have to be settled.
        // Also when subscriptions are switched off: the ones that exist still move on, and charges are still read.
        startSubscriptionJobs({ config, provider: payments, logger, seconds: config.subscriptions.jobSeconds }),
        ...(payments ? [startPaymentJobs({ config, provider: payments, logger, seconds: config.payments.reconcileSeconds })] : []),
      ] : [];

    return {
      server,
      // Resolves to true when every request finished, or false when the deadline cut some off.
      stop(reason) {
        stopping ??= (async () => {
          logger.info({ reason }, "FOODBOX API shutting down");
          let finished = true;
          const deadline = setTimeout(() => {
            finished = false;
            logger.error("Graceful shutdown timed out. Closing the remaining connections");
            server.closeAllConnections();
          }, shutdownMs);
          try {
            await Promise.all([
              new Promise((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); }),
              ...jobs.map((stopJob) => stopJob()),
            ]);
          } finally {
            clearTimeout(deadline);
            await disconnectDatabase();
            unwatch();
          }
          logger.info("FOODBOX API stopped");
          logger.flush?.();
          return finished;
        })();
        return stopping;
      },
    };
  } catch (error) {
    unwatch();
    await disconnectDatabase();
    throw error;
  }
}
