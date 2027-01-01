import { useState } from "react";
import { Link } from "react-router-dom";
import { Package } from "lucide-react";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useAuth } from "@/context/auth-context";
import { useCart } from "@/context/CartContext";
import { useWishlist } from "@/context/wishlist-context";
import { availabilityText, preferredVariant, priceText, useCatalogue } from "@/lib/catalogue";

const extrasText = (addOns) => addOns.map(({ name, quantity }) => `${name}${quantity > 1 ? ` × ${quantity}` : ""}`).join(", ");

function Wish({ kit, disabled, onRemove, onMove }) {
  const { selection } = kit, choice = selection?.available ? selection : null;
  const variant = choice ? kit.variants.find(({ id }) => id === choice.variantId) : kit.available ? preferredVariant(kit.variants) : null;
  // Only a choice that is complete goes straight into the cart. Otherwise the customer picks the size first.
  const ready = Boolean(variant?.available) && (Boolean(choice) || kit.variants.length === 1);
  const page = `/product/${kit.slug}`;
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-200 p-4 dark:border-gray-800">
      {kit.image ? <img className="h-16 w-16 rounded-xl object-cover" alt="" loading="lazy" src={kit.image} /> : <Package className="h-10 w-10 text-gray-500" aria-hidden="true" />}
      <div className="min-w-44 flex-1">
        {kit.onMenu ? <Link className="font-bold hover:underline" to={page}>{kit.name}</Link> : <p className="font-bold">{kit.name}</p>}
        <p className="text-sm">{!kit.onMenu ? "No longer on the menu" : variant ? `${variant.label} · ${priceText(variant.priceMinor)}${variant.available ? "" : ` · ${availabilityText(variant.availability)}`}` : availabilityText(kit.variants[0]?.availability ?? "UNAVAILABLE")}</p>
        {choice?.addOns.length > 0 && <p className="text-xs text-gray-700 dark:text-gray-300">With {extrasText(choice.addOns)}</p>}
        {selection && !choice && kit.onMenu && <p className="text-xs text-amber-900 dark:text-amber-200">Your saved choice is not offered like that any more.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Remove ${kit.name} from your favourites`} className="min-h-11 text-sm font-semibold underline-offset-4 hover:underline">Remove</button>
        {ready ? <button type="button" disabled={disabled} aria-label={`Move ${kit.name} to the cart`} className="btn-secondary disabled:opacity-45"
          onClick={() => onMove({ variantId: variant.id, addOns: (choice?.addOns ?? []).map(({ addOnId, quantity }) => ({ addOnId, quantity })) })}>Move to cart</button>
          : kit.available && <Link to={page} aria-label={`Choose size for ${kit.name}`} className="btn-secondary">Choose size</Link>}
      </div>
    </li>
  );
}

export default function WishlistPanel() {
  const { user } = useAuth();
  const { save } = useWishlist();
  const { moveWish, busy } = useCart();
  const [page, setPage] = useState(1);
  const [state, setState] = useState({});
  const { data, meta, error, pending, reload } = useCatalogue(`/wishlist?page=${page}&limit=12`, { privateAccess: true, live: true, keep: true, scope: user.id });
  // The last meal of a page may just have gone.
  if (meta && page > 1 && page > meta.totalPages) setPage(Math.max(1, meta.totalPages));

  async function act(work, message) {
    setState({ pending: true });
    try {
      await work();
      setState({ message });
    } catch (failure) {
      setState({ error: failure });
      reload();
    }
  }
  return (
    <section className="card-base space-y-4 p-5" aria-labelledby="favourite-meals">
      <h3 id="favourite-meals" className="text-lg font-bold">Favourite Meals{meta?.total > 0 && <span className="ml-2 text-sm font-medium text-gray-700 dark:text-gray-300">{meta.total}</span>}</h3>
      <div role="status" className="text-sm">{state.message}{pending && "Loading your favourites…"}</div>
      {state.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{state.error.message}</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data?.length === 0 && <p className="text-sm">Save meal kits from the <Link className="underline" to="/meal-kits">catalogue</Link> to find them here.</p>}
      {data?.length > 0 && <ul className="space-y-4">{data.map((kit) => (
        <Wish key={kit.id} kit={kit} disabled={busy || state.pending} onRemove={() => act(() => save(kit, false), `${kit.name} was removed.`)} onMove={(choice) => act(() => moveWish(kit.id, choice), `${kit.name} moved to your cart.`)} />
      ))}</ul>}
      {meta?.totalPages > 1 && <nav aria-label="Favourite meals pages" className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary disabled:opacity-45" disabled={!meta.hasPrevious} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="text-sm">Page {meta.page} of {meta.totalPages}</span>
        <button type="button" className="btn-secondary disabled:opacity-45" disabled={!meta.hasNext} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </section>
  );
}
