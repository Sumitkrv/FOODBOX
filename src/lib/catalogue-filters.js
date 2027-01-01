// The address bar holds the filters, so a page can be refreshed, shared, and reached with "Back".
// This file turns an address into filters and filters into an address or an API request.
import { allergens, dietaryTags, diets, difficulties, labelOf, spiceLabels } from "./catalogue-labels.js";
import { parseRupees, priceText, rupeesInput } from "./money.js";

const codes = (pairs) => pairs.map(([code]) => code);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const cookingTimes = ["15", "30", "45", "60"];
export const ratings = ["3", "4"];
export const pageSize = 12;

// Groups that accept several values. Any of them may match.
const lists = {
  category: (value) => slug.test(value) && value.length <= 80,
  diet: (value) => codes(diets).includes(value),
  preference: (value) => codes(dietaryTags).includes(value),
  excludeAllergen: (value) => codes(allergens).includes(value),
  servings: (value) => /^([1-9]|1\d|20)$/.test(value),
  spice: (value) => /^[1-5]$/.test(value),
  difficulty: (value) => codes(difficulties).includes(value),
};
const single = {
  maxCookingMinutes: (value) => /^[1-9]\d{0,2}$/.test(value) && Number(value) <= 480,
  minPrice: (value) => parseRupees(value) !== null,
  maxPrice: (value) => parseRupees(value) !== null,
  minRating: (value) => /^[1-5]$/.test(value),
};
const flags = ["available", "featured"];
export const sortOptions = [
  ["", "Recommended"], ["price_asc", "Price: low to high"], ["price_desc", "Price: high to low"],
  ["cooking_time", "Quickest to cook"], ["newest", "Newest first"], ["rating", "Highest rated"],
];

export const emptyFilters = Object.freeze({
  q: "", ...Object.fromEntries(Object.keys(lists).map((name) => [name, []])), ...Object.fromEntries(Object.keys(single).map((name) => [name, ""])),
  available: false, featured: false, sort: "", page: 1,
});

/** Reads an address. Values that mean nothing are left out instead of causing an error. */
export function readFilters(params) {
  const filters = { ...emptyFilters, q: (params.get("q") ?? "").trim().slice(0, 80) };
  for (const [name, valid] of Object.entries(lists)) filters[name] = [...new Set(params.getAll(name).filter(valid))].sort().slice(0, 20);
  for (const [name, valid] of Object.entries(single)) filters[name] = valid(params.get(name) ?? "") ? params.get(name) : "";
  for (const name of flags) filters[name] = params.get(name) === "true";
  if (filters.minPrice && filters.maxPrice && parseRupees(filters.minPrice) > parseRupees(filters.maxPrice)) filters.maxPrice = "";
  if (codes(sortOptions).includes(params.get("sort"))) filters.sort = params.get("sort");
  if (/^[1-9]\d{0,3}$/.test(params.get("page") ?? "")) filters.page = Number(params.get("page"));
  return filters;
}

/** Writes an address with only what differs from "show everything", always in the same order. */
export function writeFilters(filters) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const name of Object.keys(lists)) for (const value of [...filters[name]].sort()) params.append(name, value);
  for (const name of Object.keys(single)) if (filters[name]) params.set(name, filters[name]);
  for (const name of flags) if (filters[name]) params.set(name, "true");
  if (filters.sort) params.set("sort", filters.sort);
  if (filters.page > 1) params.set("page", String(filters.page));
  return params;
}

export function cataloguePath(filters = {}) {
  const query = String(writeFilters({ ...emptyFilters, ...filters }));
  return `/meal-kits${query ? `?${query}` : ""}`;
}

/** The same filters as an API request, with prices in paise. */
export function productsPath(filters = {}, limit = pageSize) {
  const params = writeFilters({ ...emptyFilters, ...filters });
  for (const [name, apiName] of [["minPrice", "minPriceMinor"], ["maxPrice", "maxPriceMinor"]]) {
    if (!params.has(name)) continue;
    params.set(apiName, String(parseRupees(params.get(name))));
    params.delete(name);
  }
  params.set("limit", String(limit));
  return `/products?${params}`;
}

/** Collections arrive with API names. */
export function fromApiFilters({ minPriceMinor, maxPriceMinor, maxCookingMinutes, ...rest }) {
  return {
    ...rest,
    ...Object.fromEntries(Object.entries(rest).filter(([, value]) => Array.isArray(value)).map(([name, values]) => [name, values.map(String)])),
    ...(minPriceMinor !== undefined && { minPrice: rupeesInput(minPriceMinor) }), ...(maxPriceMinor !== undefined && { maxPrice: rupeesInput(maxPriceMinor) }),
    ...(maxCookingMinutes !== undefined && { maxCookingMinutes: String(maxCookingMinutes) }),
  };
}

export const toggle = (values, value) => values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];

/** One entry per active choice, with the filters that remain when it is removed. */
export function activeChoices(filters, categoryNames = new Map()) {
  const names = {
    category: (value) => categoryNames.get(value) ?? labelOf([], value),
    diet: (value) => labelOf(diets, value), preference: (value) => labelOf(dietaryTags, value),
    excludeAllergen: (value) => `Without ${labelOf(allergens, value).toLowerCase()}`,
    servings: (value) => `${value} ${value === "1" ? "serving" : "servings"}`,
    spice: (value) => `Spice: ${spiceLabels[value - 1]}`, difficulty: (value) => labelOf(difficulties, value),
    maxCookingMinutes: (value) => `${value} minutes or less`, minRating: (value) => `${value} stars and up`,
    minPrice: (value) => `From ${priceText(parseRupees(value))}`, maxPrice: (value) => `Up to ${priceText(parseRupees(value))}`,
    available: () => "Can be ordered now", featured: () => "Chosen by FOODBOX", q: (value) => `“${value}”`,
  };
  const without = (change) => ({ ...filters, ...change, page: 1 });
  return [
    ...(filters.q ? [{ key: "q", label: names.q(filters.q), next: without({ q: "" }) }] : []),
    ...Object.keys(lists).flatMap((name) => filters[name].map((value) => ({ key: `${name}:${value}`, label: names[name](value), next: without({ [name]: toggle(filters[name], value) }) }))),
    ...Object.keys(single).filter((name) => filters[name]).map((name) => ({ key: name, label: names[name](filters[name]), next: without({ [name]: "" }) })),
    ...flags.filter((name) => filters[name]).map((name) => ({ key: name, label: names[name](), next: without({ [name]: false }) })),
  ];
}

/** First, last, and the pages around the current one. `null` marks a gap. */
export function pagesToShow(page, totalPages) {
  const wanted = [...new Set([1, page - 1, page, page + 1, totalPages])].filter((entry) => entry >= 1 && entry <= totalPages).sort((a, b) => a - b);
  return wanted.flatMap((entry, index) => index && entry - wanted[index - 1] > 1 ? [null, entry] : [entry]);
}
