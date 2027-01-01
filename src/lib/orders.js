import { useEffect } from "react";
import { useCatalogue } from "./catalogue";
import { terminalStatuses } from "./order-labels";

export * from "./order-labels";

export function useLiveOrder(path) {
  const result = useCatalogue(path, { privateAccess: true, live: true });
  const { data, reload } = result;
  const settled = terminalStatuses.includes(data?.status) && !(data.status === "delivered" && data.payment && ["pending", "pending_collection"].includes(data.payment.status)) && !data.payment?.refundPendingMinor;
  useEffect(() => {
    if (!path || settled) return;
    const interval = window.setInterval(() => { if (!document.hidden) reload(); }, 20_000);
    return () => window.clearInterval(interval);
  }, [path, settled, reload]);
  return result;
}
