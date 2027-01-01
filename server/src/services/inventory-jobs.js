import { expireReservations, invalidateBlockedHolds, sweepCheckouts } from "./hold-sweep.js";
import { flagBlockedOrders } from "./order-lifecycle.js";
import { refreshAlerts } from "./stock-alerts.js";

/**
 * One round: end checkouts that ran out or no longer match the shop, release other overdue holds, end
 * holds on blocked batches, and bring the alerts up to date.
 * What is due is read from the database each time, so a restart or a second server loses nothing.
 */
export async function sweepInventory(logger, config) {
  const onError = (error, id) => logger.warn({ holdId: String(id), code: error.code, errorType: error.name }, "A hold could not be released and will be retried");
  const checkouts = await sweepCheckouts({ config, onError });
  const expired = await expireReservations({ onError });
  const invalidated = await invalidateBlockedHolds({ onError });
  const flagged = await flagBlockedOrders({ onError });
  const alerts = await refreshAlerts();
  if (expired || invalidated || checkouts.expired || checkouts.invalidated) logger.info({ expired, invalidated, checkouts }, "Holds released");
  if (flagged) logger.info({ flagged }, "Orders need a decision about their ingredients");
  return { expired, invalidated, checkouts, flagged, alerts };
}

export function startInventoryJobs({ logger, seconds, config }) {
  let active;
  function run() {
    active ??= sweepInventory(logger, config)
      .catch((error) => logger.error({ errorType: error.name, code: error.code }, "Inventory background work failed and will be retried"))
      .finally(() => { active = undefined; });
  }
  const timer = setInterval(run, seconds * 1000).unref();
  run();
  // Shutdown waits for the round that is running, so no transaction is cut off.
  return async () => {
    clearInterval(timer);
    await active;
  };
}
