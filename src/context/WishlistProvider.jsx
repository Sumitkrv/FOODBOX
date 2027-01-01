import { useEffect, useEffectEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth-context";
import { WishlistContext } from "./wishlist-context";
import { privateGet, privateWrite } from "@/lib/auth-client";
import { takeWish, wishKeys } from "@/lib/wish-intent";

/** Knows which meals are saved, for the hearts. The list itself is loaded by its own page. */
export default function WishlistProvider({ children }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const scope = user?.id ?? null, queryKey = ["private", scope, "/wishlist/ids"];
  const { data, isPending } = useQuery({
    queryKey, queryFn: ({ signal }) => privateGet("/wishlist/ids", { signal }), enabled: Boolean(scope), staleTime: 0, refetchOnWindowFocus: "always",
  });
  const [message, setMessage] = useState(null);

  /** Shows the heart at once and takes it back when the API refuses. */
  async function save({ id }, saved) {
    await client.cancelQueries({ queryKey });
    const change = (on) => client.setQueryData(queryKey, (before) => before && { productIds: on ? [id, ...before.productIds.filter((entry) => entry !== id)] : before.productIds.filter((entry) => entry !== id) });
    change(saved);
    try {
      await privateWrite(`/wishlist/items/${id}`, saved ? "PUT" : "DELETE");
      void client.invalidateQueries(wishKeys(scope));
    } catch (error) {
      change(!saved);
      throw error;
    }
  }

  const finishWish = useEffectEvent(async () => {
    const wish = takeWish();
    if (!wish) return;
    try {
      await save(wish, true);
      setMessage({ scope, text: `${wish.name} is in your favourites.` });
    } catch (error) {
      setMessage({ scope, text: `${wish.name} could not be saved. ${error.message}` });
    }
  });
  useEffect(() => {
    if (scope) queueMicrotask(() => void finishWish());
  }, [scope]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <WishlistContext.Provider value={{ saved: new Set(scope ? data?.productIds : []), pending: Boolean(scope) && isPending, save }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-24 z-50 flex justify-center">
        {message?.scope === scope && message && <p className="rounded-2xl bg-gray-900 px-5 py-3 text-sm font-semibold text-white shadow-xl">{message.text}</p>}
      </div>
    </WishlistContext.Provider>
  );
}
