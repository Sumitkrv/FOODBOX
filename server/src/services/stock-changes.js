import { commerceTransaction } from "../config/commerce-transaction.js";
import { refreshAlerts } from "./stock-alerts.js";
import { forgetStockView } from "./stock-view.js";

/**
 * Call it after a committed stock change. The change itself is already safe, so a problem here must
 * not turn it into an error: the background job brings the alerts up to date. `ingredients` is a list
 * of IDs or a promise of one.
 */
export async function stockChanged(ingredients) {
  forgetStockView();
  try {
    await refreshAlerts([...new Set((await ingredients).map(String))]);
  } catch { /* See above. */ }
}

/** Runs a stock change in its own transaction. `ingredientsOf` reads the changed ingredients from its result. */
export async function stockTransaction(work, ingredientsOf) {
  const attempt = () => commerceTransaction(work);
  const result = await attempt().catch((error) => {
    // Two requests with the same operation ID arrived together. The second run finds what the first one saved.
    if (error.code === 11000 && error.keyPattern?.operationId) return attempt();
    throw error;
  });
  await stockChanged(ingredientsOf(result));
  return result;
}
