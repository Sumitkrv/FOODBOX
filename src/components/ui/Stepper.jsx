import { Minus, Plus } from "lucide-react";

const button = "flex h-11 w-11 items-center justify-center rounded-xl text-gray-900 hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400 disabled:hover:bg-transparent";

export default function Stepper({ label, value, min, max, onChange }) {
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-2xl border border-gray-300 bg-white">
      <button type="button" aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className={button}><Minus className="h-4 w-4" aria-hidden="true" /></button>
      <output aria-live="polite" className="w-8 text-center text-sm font-bold tabular-nums text-gray-900">{value}</output>
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={button}><Plus className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}
