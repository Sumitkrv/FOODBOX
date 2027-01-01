import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { useCart } from "@/context/CartContext";
import { privateWrite } from "@/lib/auth-client";
import { showsOldCatalogue } from "@/lib/cart-api";
import { explainChanges, fitChoice, provisionalPrice, startingChoice } from "@/lib/product-selection";
import { useDebounced } from "@/lib/use-debounced";

const outdated = (error) => error?.code === "PRODUCT_CHANGED" || error?.status === 404;

/**
 * Everything a customer can choose on a product page. The page shows its own sum at once, and the
 * API's quote replaces it a moment later. When the product changes in the meantime, the customer
 * sees what is different and has to agree before anything goes into the cart. The cart page uses the
 * same choices to edit a line: `initial` is that line, and `submit` saves it instead of adding a kit.
 */
export function usePurchase(kit, { preview = false, initial, submit, label = "Add to Box" } = {}) {
  const [params] = useSearchParams();
  const client = useQueryClient();
  const { addItem, busy, loading } = useCart();
  const [seen, setSeen] = useState(kit);
  const [wanted, setWanted] = useState(() => initial ?? startingChoice(kit, params.get("size")));
  const [notices, setNotices] = useState(() => initial ? fitChoice(kit, initial).removed : []);
  const [adding, setAdding] = useState({ pending: false, error: "" });

  const { choice, variant } = fitChoice(kit, wanted);
  const changes = seen.revision === kit.revision ? [] : explainChanges(seen, kit, wanted);
  const provisional = provisionalPrice(kit, choice);

  const body = variant && {
    variantId: variant.id, quantity: choice.quantity, productRevision: kit.revision,
    addOns: Object.entries(choice.extras).map(([addOnId, { quantity }]) => ({ addOnId, quantity })),
  };
  const request = JSON.stringify(body);
  const settled = useDebounced(request, 300);
  const readQuote = (text) => ({
    queryKey: ["quote", kit.slug, text], queryFn: ({ signal }) => privateWrite(`/products/${kit.slug}/quote`, "POST", JSON.parse(text), { signal }),
  });
  const quoting = useQuery({ ...readQuote(settled), enabled: Boolean(body) && !preview && settled === request, staleTime: 60_000 });
  // An answer for an earlier choice is never shown for the current one.
  const quote = settled === request ? quoting.data : undefined;
  const quoteError = settled === request && !outdated(quoting.error) ? quoting.error : null;

  const stale = settled === request && outdated(quoting.error);
  useEffect(() => {
    if (stale) void client.invalidateQueries({ queryKey: ["catalogue"] });
  }, [stale, client]);

  function choose(next) {
    const fitted = fitChoice(kit, next);
    setWanted(fitted.choice);
    setNotices(fitted.removed);
    setAdding({ pending: false, error: "" });
  }

  async function add() {
    setAdding({ pending: true, error: "" });
    try {
      // Asked again on every click, so a price that changed a second ago is noticed.
      await client.fetchQuery({ ...readQuote(request), staleTime: 0, retry: false });
      await (submit ? submit(body) : addItem(kit, body));
      setAdding({ pending: false, error: "" });
    } catch (error) {
      setAdding({ pending: false, error: outdated(error) ? "" : error.message });
      if (outdated(error) || showsOldCatalogue(error)) void client.invalidateQueries({ queryKey: ["catalogue"] });
    }
  }

  return {
    label, choice, variant, provisional, quote, quoteError, retryQuote: () => void quoting.refetch(), notices, changes, adding, add,
    subtotalMinor: quote?.subtotalMinor ?? provisional?.subtotalMinor ?? null,
    selectVariant: (variantId) => choose({ ...choice, variantId }),
    setQuantity: (quantity) => choose({ ...choice, quantity }),
    setExtra(addOn, quantity) {
      const { [addOn.id]: _, ...others } = choice.extras;
      choose({ ...choice, extras: quantity ? { ...others, [addOn.id]: { name: addOn.name, quantity } } : others });
    },
    acceptChanges() {
      setSeen(kit);
      setWanted(choice);
      setNotices([]);
    },
    canAdd: Boolean(variant?.available) && !changes.length && quote?.canOrder !== false && !preview && !adding.pending && !busy && !loading,
  };
}
