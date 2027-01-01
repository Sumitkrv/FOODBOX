import { allergens as allergenNames, labelsOf } from "@/lib/catalogue";
import { servingsText } from "@/lib/line-price";
import { listedNutrients, nutrientText } from "@/lib/nutrition";

const card = "rounded-3xl border border-gray-200/80 bg-white p-6 shadow-[0_2px_12px_rgba(0,0,0,0.03)] sm:p-8";
const title = "mb-4 text-xl font-bold tracking-tight text-gray-900";

/** Per serving, per kit, and with the chosen extras. A missing value says so instead of counting as zero. */
export function NutritionCard({ kit, variant, quote, hasExtras }) {
  const perServing = kit.nutritionPerServing;
  const rows = listedNutrients(perServing ?? {});
  const withExtras = hasExtras ? quote?.nutrition.withExtras : null;
  const incomplete = quote?.nutrition.incomplete ?? [];
  const columns = [
    ["Per serving", perServing], ...(variant ? [[`Per kit (${servingsText(variant.servings)})`, variant.nutrition]] : []), ...(hasExtras ? [["Kit with extras", withExtras]] : []),
  ];
  return (
    <section className={card} aria-labelledby="nutrition-title">
      <h2 id="nutrition-title" className={title}>Nutrition</h2>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 text-left text-xs text-gray-700">
              <th scope="col" className="py-2 pr-3 font-semibold">Nutrient</th>
              {columns.map(([label]) => <th key={label} scope="col" className="py-2 pl-3 text-right font-semibold">{label}</th>)}
            </tr></thead>
            <tbody>
              {rows.map(([key, label, unit]) => (
                <tr key={key} className="border-b border-gray-100 last:border-0">
                  <th scope="row" className="py-2.5 pr-3 text-left font-medium text-gray-900">{label}</th>
                  {columns.map(([column, values]) => (
                    <td key={column} className="py-2.5 pl-3 text-right tabular-nums text-gray-800">
                      {values === withExtras && hasExtras && (!quote || incomplete.includes(key)) ? (quote ? "Not known" : "…") : nutrientText(values?.[key], unit)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {hasExtras && incomplete.length > 0 && <p className="mt-3 text-xs text-gray-700">“Not known” means that at least one chosen extra has no value for this nutrient.</p>}
        </div>
      ) : <p className="text-sm text-gray-700">Nutrition values are not listed for this meal yet.</p>}
    </section>
  );
}

export function AllergenCard({ kit, extras }) {
  const { codes, reviewed, crossContactNote } = kit.allergens;
  return (
    <section className={card} aria-labelledby="allergens-title">
      <h2 id="allergens-title" className={title}>Allergens and storage</h2>
      <div className={`rounded-2xl border p-4 text-sm ${reviewed ? "border-gray-200 bg-gray-50 text-gray-900" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
        {codes.length > 0 && <p><strong>Contains:</strong> {labelsOf(allergenNames, codes)}</p>}
        {reviewed
          ? codes.length === 0 && <p>Our review of the recipe found none of the 14 allergens we check for.</p>
          : <p className={codes.length ? "mt-1" : ""}>The allergen list for this meal has not been confirmed yet. It may contain {codes.length ? "other allergens" : "allergens"} that are not shown here.</p>}
        {extras.map(({ id, name, allergens }) => (
          <p key={id} className="mt-1"><strong>{name}:</strong> {allergens.codes.length ? `contains ${labelsOf(allergenNames, allergens.codes).toLowerCase()}` : allergens.reviewed ? "none of the allergens we check for" : "allergens not confirmed yet"}{allergens.codes.length > 0 && !allergens.reviewed && ", list not confirmed yet"}</p>
        ))}
        {crossContactNote && <p className="mt-2">{crossContactNote}</p>}
      </div>
      <p className="mt-3 text-xs text-gray-700">If you have an allergy, read the label on the box before you cook.</p>
      <dl className="mt-5 space-y-3 text-sm">
        <div><dt className="font-semibold text-gray-900">How to store it</dt><dd className="text-gray-700">{kit.storageInstructions ?? "Not listed yet."}</dd></div>
        {kit.shelfLifeDays && <div><dt className="font-semibold text-gray-900">Keeps for</dt><dd className="text-gray-700">{kit.shelfLifeDays} {kit.shelfLifeDays === 1 ? "day" : "days"} when stored as described</dd></div>}
      </dl>
    </section>
  );
}
