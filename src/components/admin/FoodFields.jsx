import { allergens } from "@/lib/catalogue";
import { nutrients } from "@/lib/nutrition";
import { Check, CheckList, Field } from "./fields";

export function NutritionFields({ legend, value, onChange, errors }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-200">{legend}</legend>
      <p className="text-xs text-slate-400">Leave a field empty when the value is not known. Customers then see “Not listed”.</p>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {nutrients.map(([key, label, unit]) => <Field key={key} label={`${label} (${unit})`} inputMode="decimal" value={value[key]} error={errors[`nutrition.${key}`]} onChange={(text) => onChange({ ...value, [key]: text })} />)}
      </div>
    </fieldset>
  );
}

export function AllergenFields({ form, set, errors, hint, again }) {
  return (
    <div className="space-y-2">
      <CheckList legend="Allergens" options={allergens} value={form.allergenCodes} error={errors.allergenCodes} hint={hint} onChange={(allergenCodes) => set({ allergenCodes })} />
      <Check label="Someone checked this allergen list and it is complete" checked={form.allergensReviewed} onChange={(allergensReviewed) => set({ allergensReviewed })} />
      {again && !form.allergensReviewed && <p role="status" className="text-sm text-amber-200">The ingredients changed. Check the allergens again, then tick the box.</p>}
    </div>
  );
}
