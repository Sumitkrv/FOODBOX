import { priceText } from "@/lib/catalogue";
import { useCart } from "@/context/CartContext";

const kits = (count) => `${count} meal ${count === 1 ? "kit" : "kits"}`;

/** What came back into the cart, what did not, and what changed since the earlier order. */
export default function ReorderResult({ result }) {
  const cart = useCart();
  const missing = result.items.filter(({ added, requested }) => added < requested);
  const changed = result.items.filter(({ added, priceChanged, recipeChanged }) => added > 0 && (priceChanged || recipeChanged));
  return (
    <div role="status" className="space-y-2 text-sm">
      <p className="font-semibold">{result.added ? `${kits(result.added)} added to your cart at today's prices.` : "No items could be added to your cart."}</p>
      {missing.length > 0 && (
        <ul aria-label="Not added">
          {missing.map((item, index) => <li key={`${item.name}-${index}`}>{item.name}: {item.added} of {item.requested} added. {item.message}</li>)}
        </ul>
      )}
      {changed.length > 0 && (
        <ul aria-label="Changed since your order">
          {changed.map((item, index) => (
            <li key={`${item.name}-${index}`}>
              {item.name}:{item.priceChanged && ` the price per kit was ${priceText(item.previousUnitMinor)} and is ${priceText(item.unitMinor)} now.`}{item.recipeChanged && " What is in the kit changed."} Review it in your cart.
            </li>
          ))}
        </ul>
      )}
      {result.added > 0 && <button type="button" className="btn-secondary" onClick={() => cart.setIsOpen(true)}>View cart</button>}
    </div>
  );
}
