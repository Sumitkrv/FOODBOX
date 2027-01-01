import { ShoppingCart } from "lucide-react";
import Stepper from "@/components/ui/Stepper";
import { availabilityText, priceText } from "@/lib/catalogue";
import { servingsText } from "@/lib/line-price";
import { extrasFor } from "@/lib/product-selection";

const clock = new Intl.DateTimeFormat("en-IN", { timeStyle: "short" });
const maxKits = 25;
const heading = "mb-2 text-sm font-bold text-gray-900";

function Extra({ addOn, quantity, onChange }) {
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-2xl border p-3 ${quantity ? "border-gray-900 bg-gray-50" : "border-gray-200 bg-white"}`}>
      {addOn.image && <img src={addOn.image} alt="" loading="lazy" className="h-12 w-12 rounded-xl object-cover" />}
      <div className="min-w-32 flex-1">
        <p className="text-sm font-semibold text-gray-900">{addOn.name}</p>
        <p className="text-xs text-gray-700">{priceText(addOn.priceMinor)} each{addOn.minQuantity > 1 && ` · at least ${addOn.minQuantity}`} · up to {addOn.maxQuantity} per kit</p>
        {addOn.description && <p className="mt-0.5 text-xs text-gray-600">{addOn.description}</p>}
      </div>
      {quantity ? (
        // Below the smallest quantity there is only "none".
        <Stepper label={`${addOn.name} per kit`} value={quantity} min={0} max={addOn.maxQuantity} onChange={(next) => onChange(next < addOn.minQuantity ? 0 : next)} />
      ) : (
        <button type="button" aria-label={`Add ${addOn.name}`} onClick={() => onChange(addOn.minQuantity)} className="min-h-11 rounded-xl border border-gray-300 px-4 text-sm font-semibold text-gray-900 hover:border-gray-900">Add</button>
      )}
    </li>
  );
}

export function AddButton({ purchase, className }) {
  const { variant, adding, canAdd, add, changes, quote, label } = purchase;
  return (
    <button type="button" onClick={add} disabled={!canAdd}
      className={`inline-flex items-center justify-center gap-2 bg-gradient-to-r from-[#FF6B35] to-[#FF8C5A] font-bold text-white shadow-[0_6px_20px_rgba(255,107,53,0.25)] transition-transform hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-55 ${className}`}>
      <ShoppingCart className="h-4 w-4 shrink-0" aria-hidden="true" />
      {adding.pending ? "Checking…" : !variant ? "Choose a size" : changes.length ? "Review the changes" : !variant.available ? (variant.availability === "UNKNOWN" ? "Not confirmed" : "Unavailable") : quote?.canOrder === false ? "Change your selection" : label}
    </button>
  );
}

/** Size, extras, number of kits, and the price made of them. */
export default function PurchasePanel({ kit, purchase, buttonRef }) {
  const { choice, variant, provisional, quote, quoteError, retryQuote, notices, changes, adding, subtotalMinor } = purchase;
  const extras = extrasFor(kit, choice.variantId);
  const limit = quote ? Math.max(choice.quantity, Math.min(maxKits, quote.maxQuantity)) : maxKits;
  const limited = quote?.warnings.filter(({ code }) => code !== "NUTRITION_INCOMPLETE") ?? [];

  return (
    <section aria-label="Your selection" className="space-y-6 rounded-3xl border border-gray-200 bg-white p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)] sm:p-6">
      <fieldset>
        <legend className={heading}>Serving size</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {kit.variants.map((option) => (
            <label key={option.id} className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${option.id === choice.variantId ? "border-gray-900 bg-gray-50" : "border-gray-200 hover:border-gray-400"}`}>
              <input type="radio" name="size" className="h-4 w-4 accent-gray-900" checked={option.id === choice.variantId} onChange={() => purchase.selectVariant(option.id)} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-gray-900">{option.label}</span>
                <span className="block text-xs text-gray-700">
                  {option.available ? option.label !== servingsText(option.servings) && servingsText(option.servings) : availabilityText(option.availability)}
                </span>
              </span>
              <span className="text-right text-sm font-bold text-gray-900">
                {priceText(option.priceMinor)}
                {option.compareAtMinor && <s className="block text-xs font-normal text-gray-600"><span className="sr-only">Earlier price </span>{priceText(option.compareAtMinor)}</s>}
              </span>
            </label>
          ))}
        </div>
        {!variant && <p role="alert" className="mt-2 text-sm font-medium text-red-700">Choose a serving size to see the price.</p>}
      </fieldset>

      {extras.length > 0 && (
        <div>
          <h2 className={heading}>Extras for each kit</h2>
          <ul className="space-y-2">
            {extras.map((addOn) => <Extra key={addOn.id} addOn={addOn} quantity={choice.extras[addOn.id]?.quantity ?? 0} onChange={(quantity) => purchase.setExtra(addOn, quantity)} />)}
          </ul>
        </div>
      )}
      <div role="status">
        {notices.map((notice) => <p key={notice} className="mt-1 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950">{notice}</p>)}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-gray-900">Number of kits</h2>
          {variant && <p className="text-xs text-gray-700">{choice.quantity} × {servingsText(variant.servings)} = {servingsText(variant.servings * choice.quantity)}</p>}
        </div>
        <Stepper label="Number of kits" value={choice.quantity} min={1} max={limit} onChange={purchase.setQuantity} />
      </div>

      {changes.length > 0 && (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 className="font-bold">This meal changed while you were looking at it</h2>
          <ul className="my-2 list-disc space-y-1 pl-5">{changes.map((change) => <li key={change}>{change}</li>)}</ul>
          <button type="button" onClick={purchase.acceptChanges} className="min-h-11 rounded-xl bg-gray-900 px-4 font-semibold text-white">Continue with the new details</button>
        </div>
      )}

      {provisional && (
        <div className="border-t border-gray-200 pt-4">
          <dl className="space-y-1 text-sm text-gray-700">
            <div className="flex justify-between gap-3"><dt>{variant.label}</dt><dd>{priceText(quote?.baseMinor ?? provisional.baseMinor)}</dd></div>
            {(quote?.addOns ?? provisional.lines).map(({ id, name, quantity, amountMinor }) => (
              <div key={id} className="flex justify-between gap-3"><dt>{name}{quantity > 1 && ` × ${quantity}`}</dt><dd>{priceText(amountMinor)}</dd></div>
            ))}
            {choice.quantity > 1 && <div className="flex justify-between gap-3"><dt>{choice.quantity} kits</dt><dd>{choice.quantity} × {priceText(quote?.kitMinor ?? provisional.kitMinor)}</dd></div>}
          </dl>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-gray-700">Total, without delivery</p>
              <p data-testid="total" className="whitespace-nowrap text-3xl font-extrabold tracking-tight text-gray-900">{priceText(subtotalMinor)}</p>
            </div>
            <div ref={buttonRef} className="w-full sm:w-auto"><AddButton purchase={purchase} className="h-12 w-full rounded-2xl px-7 text-sm sm:w-auto" /></div>
          </div>
          <p role="status" className="mt-2 text-xs text-gray-700">
            {quote ? `Price checked at ${clock.format(new Date(quote.quotedAt))}. The final price is set when you order.` : quoteError ? "" : "Checking the price…"}
          </p>
          {quoteError && <p role="alert" className="mt-2 text-sm text-red-700">{quoteError.message} <button type="button" onClick={retryQuote} className="font-semibold underline">Try again</button></p>}
          {quote && !quote.canOrder && !changes.length && (
            <p role="status" data-testid="availability" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950">
              {quote.availability.message}{quote.availability.reason === "QUANTITY" && quote.maxQuantity > 0 && ` Up to ${quote.maxQuantity} ${quote.maxQuantity === 1 ? "kit is" : "kits are"} possible now.`}
            </p>
          )}
          {limited.map(({ code, message }) => <p key={code} role="status" className="mt-2 text-sm font-medium text-amber-900">{message}</p>)}
          {adding.error && <p role="alert" className="mt-2 text-sm text-red-700">{adding.error}</p>}
        </div>
      )}
    </section>
  );
}
