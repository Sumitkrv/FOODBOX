import { useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { privateWrite } from "@/lib/auth-client";
import { notifyCatalogueChanged, useCatalogue } from "@/lib/catalogue";

/** One page of a list whose filters live in the address, so that links, "Back", and reloading work. */
export function useStockList(path, names) {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const query = new URLSearchParams([["limit", "25"], ...[...names, "page"].filter((name) => params.get(name)).map((name) => [name, params.get(name)])]);
  const list = useCatalogue(`${path}?${query}`, { privateAccess: true, keep: true });
  return {
    ...list, value: (name) => params.get(name) ?? "", filtered: names.some((name) => params.get(name)),
    set: (name, value) => setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(name, value); else next.delete(name);
      next.delete("page");
      return next;
    }, { replace: true }),
    clear: () => setParams({}, { replace: true }),
    pagePath: (page) => { const next = new URLSearchParams(params); next.set("page", page); return `${pathname}?${next}`; },
  };
}

/**
 * Sends a stock change. A second click while it runs does nothing. Trying the same change again after
 * a lost connection uses the same key, so the API cannot count it twice.
 */
export function useStockAction() {
  const [state, setState] = useState({ pending: false, error: null });
  const attempt = useRef({}), working = useRef(false);
  async function send(path, body = {}) {
    if (working.current) return null;
    working.current = true;
    setState({ pending: true, error: null });
    const text = path + JSON.stringify(body);
    if (attempt.current.text !== text) attempt.current = { text, key: crypto.randomUUID() };
    try {
      const result = await privateWrite(path, "POST", body, { idempotencyKey: attempt.current.key });
      attempt.current = {};
      setState({ pending: false, error: null });
      notifyCatalogueChanged();
      return result;
    } catch (error) {
      setState({ pending: false, error });
      // Someone else changed the batch: show the new numbers, and let the person decide again.
      if (error.status === 409) notifyCatalogueChanged();
      return null;
    } finally {
      working.current = false;
    }
  }
  return { ...state, send, errors: Object.fromEntries((state.error?.details ?? []).map(({ field, message }) => [String(field).replace(/^body\./, ""), message])) };
}
