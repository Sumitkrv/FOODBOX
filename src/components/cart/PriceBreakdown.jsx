import { priceText } from "@/lib/catalogue";

/** Says only what is known. Prices that include tax have a tax amount only when the shop configured its rates. */
function taxText({ taxMode, taxMinor, includedTaxMinor }) {
  if (taxMode !== "inclusive") return priceText(taxMinor);
  return Number.isInteger(includedTaxMinor) ? `${priceText(includedTaxMinor)} included` : "Included in the prices";
}

/** `undecided` says that a selection still needs a decision, so this sum cannot be the final one. */
export default function PriceBreakdown({ pricing, deliveryKnown, charge, undecided, darkSurface = false }) {
  const rows = [
    ["Subtotal", priceText(pricing.subtotalMinor)],
    ["Discount", pricing.discountMinor ? `−${priceText(pricing.discountMinor)}` : priceText(0)],
    ["Delivery", deliveryKnown ? priceText(pricing.deliveryMinor) : "At checkout"],
    ...(charge?.surchargeMinor > 0 ? [["Of which for the chosen time", priceText(charge.surchargeMinor)]] : []),
    ["Tax", deliveryKnown ? taxText(pricing) : "At checkout"],
  ];
  return (
    <dl className={`space-y-2 text-sm ${darkSurface ? "text-slate-300" : "text-gray-700 dark:text-gray-300"}`}>
      {rows.map(([label, value]) => <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd>{value}</dd></div>)}
      <div className={`flex justify-between gap-3 border-t pt-3 text-base font-extrabold ${darkSurface ? "border-slate-700 text-slate-100" : "border-gray-200 text-gray-900 dark:text-white"}`}>
        <dt>{deliveryKnown ? "Total" : undecided ? "So far, not final" : "Estimated total"}</dt><dd>{priceText(pricing.totalMinor)}</dd>
      </div>
    </dl>
  );
}
