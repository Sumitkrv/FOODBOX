import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { maxKits } from "@/lib/guest-cart";

const button = "flex h-11 w-11 items-center justify-center rounded-xl hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-gray-800";

/** Buttons and a number to type. A number that is not possible is explained and never changed silently. */
export default function QuantityField({ line, disabled, onChange }) {
  const [typed, setTyped] = useState(null);
  const { quantity } = line, { name } = line.kit;
  const problem = typed !== null && !(/^\d{1,3}$/.test(typed) && Number(typed) >= 1 && Number(typed) <= maxKits) ? `Enter 1 to ${maxKits}.` : "";
  function finish() {
    if (typed !== null && !problem && Number(typed) !== quantity) onChange(Number(typed));
    if (!problem) setTyped(null);
  }
  const step = (next) => { setTyped(null); onChange(next); };
  return (
    <div>
      <div role="group" aria-label={`Quantity of ${name}`} className="inline-flex items-center rounded-2xl border border-gray-300 bg-white dark:border-gray-700 dark:bg-gray-950">
        <button type="button" className={button} aria-label={`Decrease ${name} quantity`} disabled={disabled || quantity <= 1} onClick={() => step(Math.min(quantity - 1, maxKits))}><Minus className="h-4 w-4" aria-hidden="true" /></button>
        <input inputMode="numeric" aria-label={`Kits of ${name}`} aria-invalid={Boolean(problem)} value={typed ?? quantity} disabled={disabled} className="h-11 w-12 bg-transparent text-center text-sm font-bold tabular-nums"
          onChange={(event) => setTyped(event.target.value.trim())} onBlur={finish} onKeyDown={(event) => { if (event.key === "Enter") finish(); if (event.key === "Escape") setTyped(null); }} />
        <button type="button" className={button} aria-label={`Increase ${name} quantity`} disabled={disabled || quantity >= Math.min(maxKits, line.maxQuantity)} onClick={() => step(quantity + 1)}><Plus className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {problem && <p role="alert" className="mt-1 text-xs font-semibold text-red-700 dark:text-red-300">{problem}</p>}
    </div>
  );
}
