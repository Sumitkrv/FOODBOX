import { priceText } from "@/lib/catalogue";
import { linePrice, servingsText } from "@/lib/line-price";

/** Itemizes one cart, quote, or order line so its parts reconcile with the line total. */
export default function LineBreakdown({ item, className = "text-gray-600 dark:text-gray-300" }) {
  const { baseMinor, unitMinor, servings } = linePrice(item);
  const row = "flex justify-between gap-3";
  return (
    <dl className={`mt-1 space-y-0.5 text-xs ${className}`}>
      <div className={row}><dt>{item.label ?? item.configurationLabel ?? (servings ? servingsText(servings) : "Meal kit")}</dt><dd>{priceText(baseMinor)}</dd></div>
      {item.addOns.map((addOn) => (
        <div key={addOn.code} className={row}>
          <dt>+ {addOn.name}{addOn.quantity > 1 && ` × ${addOn.quantity}`}</dt><dd>{priceText(addOn.unitAmountMinor * (addOn.quantity ?? 1))}</dd>
        </div>
      ))}
      {item.quantity > 1 && servings && <div className={row}><dt>Makes</dt><dd>{servingsText(servings * item.quantity)}</dd></div>}
      {item.quantity > 1 && <div className={row}><dt>Quantity</dt><dd>{item.quantity} × {priceText(unitMinor)}</dd></div>}
    </dl>
  );
}
