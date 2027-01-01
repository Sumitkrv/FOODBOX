import { useCallback } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { privateGet, publicGet } from "./auth-client";

export * from "./catalogue-labels";
export { cataloguePath, productsPath } from "./catalogue-filters";
export { priceText } from "./money";
export { notifyCatalogueChanged } from "./query-client";

/** The smallest price among the sizes that can be ordered, else among all of them. */
export function preferredVariant(variants) {
  return [...variants].sort((a, b) => Number(b.available) - Number(a.available) || a.priceMinor - b.priceMinor || a.servings - b.servings)[0];
}

/**
 * Reads from the API. The same request from two components is sent once, and a request nobody
 * needs any more is cancelled. Options: `live` reads again when the window gets focus, `keep`
 * shows the previous page while the next one loads, `fresh` asks again each time a part of the page
 * opens, and `scope` separates people.
 */
export function useCatalogue(path, { privateAccess = false, live = false, keep = false, fresh = false, scope = null } = {}) {
  const { data: result, error, isPending, isPlaceholderData, isFetching, refetch } = useQuery({
    queryKey: [privateAccess ? "private" : "catalogue", scope, path],
    queryFn: async ({ signal }) => {
      const { data, meta } = await (privateAccess ? privateGet(path, { signal, envelope: true }) : publicGet(path, signal));
      return { data, meta };
    },
    enabled: Boolean(path),
    staleTime: privateAccess || fresh ? 0 : 30_000,
    gcTime: privateAccess ? 0 : 300_000,
    refetchOnWindowFocus: live ? "always" : false,
    placeholderData: keep ? keepPreviousData : undefined,
  });
  const reload = useCallback(() => void refetch(), [refetch]);
  // A lost connection does not take away a public page that is already open. Any other error does.
  const failure = error && !(result && !privateAccess && error.status === 0) ? error : undefined;
  return {
    data: failure ? undefined : result?.data, meta: failure ? undefined : result?.meta, error: failure,
    pending: Boolean(path) && isPending, updating: isPlaceholderData && isFetching, reload,
  };
}
