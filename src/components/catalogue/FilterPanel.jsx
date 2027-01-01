import { useState } from "react";
import { allergens, dietaryTags, diets, difficulties, priceText, spiceLabels } from "@/lib/catalogue";
import { cookingTimes, ratings, toggle } from "@/lib/catalogue-filters";
import { parseRupees } from "@/lib/money";

const row = "flex min-h-11 cursor-pointer items-center gap-3 text-sm text-gray-800 lg:min-h-9";
const box = "h-4 w-4 shrink-0 accent-gray-900";

function Group({ title, hint, children }) {
  return (
    <fieldset className="border-t border-gray-200 py-4 first:border-0 first:pt-0">
      <legend className="float-left mb-1 w-full text-sm font-bold text-gray-900">{title}</legend>
      <div className="clear-both">{children}{hint && <p className="mt-2 text-xs leading-relaxed text-gray-600">{hint}</p>}</div>
    </fieldset>
  );
}

/** Checkboxes with the number of meals each one gives. A group that would find nothing is not shown. */
function Choices({ title, hint, name, options, counts, filters, onChange }) {
  const count = (value) => counts?.find((entry) => String(entry.value) === value)?.count ?? 0;
  if (!options.some(([value]) => count(value) > 0 || filters[name].includes(value))) return null;
  return (
    <Group title={title} hint={hint}>
      {options.map(([value, label]) => {
        const checked = filters[name].includes(value);
        const empty = !checked && count(value) === 0;
        return (
          <label key={value} className={`${row} ${empty ? "cursor-default text-gray-500" : ""}`}>
            <input type="checkbox" className={box} checked={checked} disabled={empty} onChange={() => onChange({ [name]: toggle(filters[name], value) })} />
            <span className="min-w-0 flex-1">{label}</span>
            <span className="text-xs tabular-nums text-gray-600">{count(value)}<span className="sr-only">{count(value) === 1 ? " meal" : " meals"}</span></span>
          </label>
        );
      })}
    </Group>
  );
}

function OneOf({ title, name, any, options, filters, onChange, idPrefix }) {
  return (
    <Group title={title}>
      {[["", any], ...options].map(([value, label]) => (
        <label key={value} className={row}>
          <input type="radio" className={box} name={`${idPrefix}-${name}`} checked={filters[name] === value} onChange={() => onChange({ [name]: value })} />
          {label}
        </label>
      ))}
    </Group>
  );
}

function PriceRange({ filters, range, onChange }) {
  const [typed, setTyped] = useState({ minPrice: filters.minPrice, maxPrice: filters.maxPrice });
  const amounts = [typed.minPrice, typed.maxPrice].map((text) => text.trim() === "" ? undefined : parseRupees(text));
  const problem = amounts.includes(null) ? "Enter an amount in rupees, such as 250." : amounts[0] > amounts[1] ? "The lowest price is above the highest price." : "";
  function apply() {
    const next = { minPrice: typed.minPrice.trim(), maxPrice: typed.maxPrice.trim() };
    if (!problem && (next.minPrice !== filters.minPrice || next.maxPrice !== filters.maxPrice)) onChange(next);
  }
  return (
    <Group title="Price" hint={range && `Meals here cost ${priceText(range.minMinor)} to ${priceText(range.maxMinor)}.`}>
      <div className="mt-1 grid grid-cols-2 gap-3">
        {[["minPrice", "Lowest (₹)"], ["maxPrice", "Highest (₹)"]].map(([name, label]) => (
          <label key={name} className="text-xs font-medium text-gray-700">
            {label}
            <input type="text" inputMode="decimal" value={typed[name]} aria-invalid={Boolean(problem)} aria-describedby={problem ? "price-problem" : undefined}
              onChange={(event) => setTyped({ ...typed, [name]: event.target.value })} onBlur={apply} onKeyDown={(event) => { if (event.key === "Enter") apply(); }}
              className="mt-1 h-11 w-full min-w-0 rounded-xl border border-gray-300 bg-white px-3 text-sm text-gray-900 focus:border-gray-900 focus:outline-none" />
          </label>
        ))}
      </div>
      {problem && <p id="price-problem" role="alert" className="mt-2 text-xs font-medium text-red-700">{problem}</p>}
    </Group>
  );
}

/** Every filter. `onChange` gets only the part that changed. */
export default function FilterPanel({ filters, facets, onChange, idPrefix }) {
  const shared = { filters, onChange };
  const reviewed = facets?.allergens.reviewed ?? 0;
  const withoutCounts = facets?.allergens.options ?? [];
  // An allergen that no reviewed meal contains leaves every reviewed meal.
  const allergenCounts = allergens.map(([value]) => ({ value, count: withoutCounts.find((entry) => entry.value === value)?.count ?? reviewed }));
  return (
    <div>
      <Choices {...shared} title="Category" name="category" options={facets?.categories.map(({ value, label }) => [value, label]) ?? []} counts={facets?.categories} />
      <Choices {...shared} title="Diet" name="diet" options={diets} counts={facets?.diets} />
      <Choices {...shared} title="Dietary preference" name="preference" options={dietaryTags} counts={facets?.preferences} />
      <PriceRange key={`${filters.minPrice}-${filters.maxPrice}`} filters={filters} range={facets?.price} onChange={onChange} />
      <Choices {...shared} title="Servings" name="servings" counts={facets?.servings}
        options={[...new Set([...(facets?.servings.map(({ value }) => String(value)) ?? []), ...filters.servings])].sort((a, b) => a - b).map((value) => [value, `${value} ${value === "1" ? "person" : "people"}`])} />
      <OneOf {...shared} idPrefix={idPrefix} title="Cooking time" name="maxCookingMinutes" any="Any time" options={cookingTimes.map((value) => [value, `${value} minutes or less`])} />
      <Choices {...shared} title="Spice" name="spice" options={spiceLabels.map((label, index) => [String(index + 1), label])} counts={facets?.spice} />
      <Choices {...shared} title="Difficulty" name="difficulty" options={difficulties} counts={facets?.difficulties} />
      <Choices {...shared} title="Leave out allergens" name="excludeAllergen" options={allergens} counts={allergenCounts}
        hint="This also leaves out every meal whose allergen list has not been reviewed. It helps you choose, but it is no promise that a meal is safe for you. Always read the label on the box." />
      <OneOf {...shared} idPrefix={idPrefix} title="Customer rating" name="minRating" any="Any rating" options={ratings.map((value) => [value, `${value} stars and up`])} />
      <Group title="Availability">
        <label className={row}><input type="checkbox" className={box} checked={filters.available} onChange={() => onChange({ available: !filters.available })} /> Can be ordered now</label>
      </Group>
    </div>
  );
}
