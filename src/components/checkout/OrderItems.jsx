import LineBreakdown from "@/components/cart/LineBreakdown";
import { priceText } from "@/lib/catalogue";

/** The selections of a cart, a quote, or a checkout. A quote and a checkout keep their own names and prices. */
export default function OrderItems({ items }) {
  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-800">
      {items.map((item, index) => (
        <li key={item.id ?? item._id ?? `${item.configurationSku}:${index}`} className="py-3">
          <div className="flex justify-between gap-3">
            <p className="min-w-0 break-words font-semibold">
              {item.kit?.name ?? item.name}
              {item.box?.planName && <span className="ml-2 inline-block rounded bg-brand-orange/15 px-1.5 py-0.5 text-[11px] font-bold text-brand-orange">{item.box.planName}</span>}
            </p>
            <span className="shrink-0 text-sm font-semibold">{item.lineAmountMinor === null ? "—" : priceText(item.lineAmountMinor)}</span>
          </div>
          {item.lineAmountMinor !== null && <LineBreakdown item={item} />}
          {item.issues?.map(({ code, message }) => <p key={code} className="mt-1 text-sm text-red-700 dark:text-red-300">{message}</p>)}
        </li>
      ))}
    </ul>
  );
}
