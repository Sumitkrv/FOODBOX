import { useCart } from "@/context/CartContext";
import { priceText } from "@/lib/catalogue";
import { blockerOf } from "@/lib/cart-api";

/** What stands in the way of one line, and the decision that settles it. Nothing is decided for the customer. */
export default function LineIssues({ line }) {
  const { acceptItem, setQuantity, busy, error } = useCart();
  if (line.state === "UNCHECKED") return <p className="mt-1 text-xs font-medium text-gray-600 dark:text-gray-300">{error ? "The price could not be checked." : "Checking the price…"}</p>;
  if (!line.issues.length) return null;
  const action = "min-h-9 rounded-lg border border-current px-3 text-xs font-bold disabled:opacity-50";
  const priceMoved = line.issues.some(({ code }) => code === "PRICE_CHANGED");
  const undecided = line.unitAmountMinor !== null && line.issues.some(({ code }) => ["PRICE_CHANGED", "REVIEW_REQUIRED"].includes(code));
  const possible = blockerOf(line)?.code === "INSUFFICIENT_STOCK" || blockerOf(line)?.code === "QUANTITY_LIMIT" ? Math.min(line.maxQuantity, 25) : 0;
  return (
    <div className={`mt-2 space-y-1.5 rounded-xl p-2.5 text-xs ${blockerOf(line) ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"}`}>
      {line.issues.map(({ code, message }) => (
        <p key={code} className="font-semibold">{code === "PRICE_CHANGED"
          ? `The price changed from ${priceText(line.previousUnitAmountMinor)} to ${priceText(line.unitAmountMinor)} per kit after you added it.` : message}</p>
      ))}
      {line.missingAddOns.length > 0 && <p>Not offered now: {line.missingAddOns.map(({ code, name, quantity }) => `${name ?? code.replaceAll("-", " ")}${quantity > 1 ? ` × ${quantity}` : ""}`).join(", ")}</p>}
      <div className="flex flex-wrap gap-2">
        {possible > 0 && possible < line.quantity && <button type="button" className={action} disabled={busy} onClick={() => setQuantity(line.id, possible)}>Change to {possible} {possible === 1 ? "kit" : "kits"}</button>}
        {undecided && <button type="button" className={action} disabled={busy} onClick={() => acceptItem(line)}>{priceMoved && line.issues.every(({ code }) => code !== "REVIEW_REQUIRED") ? "Accept the new price" : "I have checked it"}</button>}
      </div>
    </div>
  );
}
