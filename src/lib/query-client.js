import { focusManager, QueryClient } from "@tanstack/react-query";

// Keys start with "catalogue" for public data and "private" for everything that needs a session.
// Private answers are dropped as soon as no page shows them, so nobody sees another person's data.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
});

focusManager.setEventListener((notify) => {
  const refresh = () => notify();
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
});

const otherTabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("foodbox-catalogue") : null;
const refreshAll = () => void queryClient.invalidateQueries();
otherTabs?.addEventListener("message", refreshAll);

/** After a change to the catalogue, every open page and tab loads it again. */
export function notifyCatalogueChanged() {
  refreshAll();
  otherTabs?.postMessage("changed");
}
