import assert from "node:assert/strict";
import { test } from "node:test";
import * as api from "../../server/src/utils/catalog-fields.js";
import { activeChoices, cataloguePath, emptyFilters, fromApiFilters, pagesToShow, productsPath, readFilters, toggle, writeFilters } from "../../src/lib/catalogue-filters.js";
import * as labels from "../../src/lib/catalogue-labels.js";
import { nutrients } from "../../src/lib/nutrition.js";
import { forgetSearch, forgetSearches, maxSearches, readSearches, rememberSearch } from "../../src/lib/recent-searches.js";

test("the website knows exactly the codes that the API accepts", () => {
  const known = (pairs) => pairs.map(([code]) => code).sort();
  assert.deepEqual(known(labels.allergens), [...api.allergens].sort());
  assert.deepEqual(known(labels.dietaryTags), [...api.dietaryTags].sort());
  assert.deepEqual(known(labels.difficulties), [...api.difficulties].sort());
  assert.deepEqual(known(labels.cuisines), [...api.cuisines].sort());
  assert.deepEqual(known([...labels.diets, ["unspecified"]]), [...api.dietTypes].sort());
  assert.deepEqual(known(nutrients), [...api.nutrients].sort());
});

const read = (query) => readFilters(new URLSearchParams(query));

test("an address turns into filters and back without losing anything", () => {
  const query = "q=paneer&category=dal-kits&category=paneer-kits&diet=vegetarian&excludeAllergen=milk&servings=2&spice=3&maxCookingMinutes=30&minPrice=100&maxPrice=498.50&available=true&sort=price_asc&page=3";
  assert.equal(String(writeFilters(read(query))), query);
  assert.equal(cataloguePath(read(query)), `/meal-kits?${query}`);
  assert.equal(cataloguePath(), "/meal-kits");
});

test("the same filters always give the same address, whatever the order of the clicks", () => {
  assert.equal(cataloguePath({ category: ["b", "a"], diet: ["egg"] }), cataloguePath({ diet: ["egg"], category: ["a", "b"] }));
});

test("values that mean nothing are ignored instead of breaking the page", () => {
  assert.deepEqual(read("diet=meat&spice=9&servings=0&maxPrice=abc&maxCookingMinutes=9999&available=yes&sort=password&page=-1&category=../admin&minRating=7&unknown=1"), { ...emptyFilters });
  assert.equal(read("minPrice=500&maxPrice=100").maxPrice, "", "a highest price below the lowest is dropped");
  assert.equal(read(`q=${"x".repeat(500)}`).q.length, 80);
  assert.deepEqual(read("category=a&category=a").category, ["a"]);
});

test("prices are sent to the API in paise", () => {
  const params = new URL(productsPath(read("minPrice=100&maxPrice=498.50")), "http://x").searchParams;
  assert.equal(params.get("minPriceMinor"), "10000");
  assert.equal(params.get("maxPriceMinor"), "49850");
  assert.equal(params.has("maxPrice"), false);
  assert.deepEqual(fromApiFilters({ maxPriceMinor: 20000, servings: [4], maxCookingMinutes: 15 }), { maxPrice: "200", servings: ["4"], maxCookingMinutes: "15" });
});

test("removing a choice keeps the others and goes back to page 1", () => {
  const filters = read("q=dal&diet=egg&diet=vegetarian&maxPrice=200&featured=true&page=4");
  const choices = activeChoices(filters);
  assert.deepEqual(choices.map(({ label }) => label), ["“dal”", "Contains egg", "Vegetarian", "Up to ₹200.00", "Chosen by FOODBOX"]);
  const { next } = choices.find(({ key }) => key === "diet:egg");
  assert.equal(String(writeFilters(next)), "q=dal&diet=vegetarian&maxPrice=200&featured=true");
  assert.deepEqual(toggle(["a"], "a"), []);
});

test("long page lists are shortened around the current page", () => {
  assert.deepEqual(pagesToShow(1, 1), [1]);
  assert.deepEqual(pagesToShow(5, 9), [1, null, 4, 5, 6, null, 9]);
  assert.deepEqual(pagesToShow(2, 4), [1, 2, 3, 4]);
});

const memory = (initial) => {
  const values = new Map(initial === undefined ? [] : [["foodbox-recent-searches", initial]]);
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key), values };
};

test("recent searches are few, unique, and newest first", () => {
  const storage = memory();
  for (let index = 0; index < 10; index += 1) rememberSearch(`meal ${index}`, storage);
  assert.equal(readSearches(storage).length, maxSearches);
  assert.deepEqual(rememberSearch("  MEAL   9 ", storage).slice(0, 2), ["MEAL 9", "meal 8"]);
  assert.ok(!forgetSearch("meal 8", storage).includes("meal 8"));
  assert.deepEqual(forgetSearches(storage), []);
  assert.equal(storage.values.size, 0);
});

test("damaged or blocked storage gives an empty list, and personal data is never kept", () => {
  for (const damaged of ["{", "null", "7", '{"a":1}', '[1,null,{"x":2}]']) assert.deepEqual(readSearches(memory(damaged)), [], damaged);
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.deepEqual(rememberSearch("dal", blocked), ["dal"]);
  assert.deepEqual(rememberSearch("someone@example.test", memory()), []);
  assert.deepEqual(rememberSearch("+91 98765 43210", memory()), []);
});
