import assert from "node:assert/strict";
import { test } from "node:test";
import { readAllergens, readNutrition } from "../src/services/catalog-legacy.js";
import { nutritionPerKit, nutritionPerServing, nutritionWithExtras, scaleAmount } from "../src/services/portions.js";
import { multiplyMinor, offerLimits, priceSelection, sumMinor } from "../src/services/pricing.js";
import { dietaryConflicts } from "../src/utils/catalog-fields.js";
import { closestWord, editDistance, nameKey, queryWords, toWords } from "../src/utils/search-words.js";

const roti = { _id: "r1", slug: "extra-roti", name: "Extra Roti", priceMinor: 3900, minQuantity: 1, maxPerKit: 4, active: true };
const raita = { _id: "r2", slug: "raita", name: "Raita", priceMinor: 2500, minQuantity: 2, maxPerKit: 4, active: true };
const kit = {
  configurations: [{ sku: "SOLO", servings: 1, priceMinor: 24900, enabled: true }, { sku: "DUO", servings: 2, priceMinor: 49800, enabled: true }, { sku: "OFF", servings: 4, priceMinor: 90000, enabled: false }],
  addOns: [{ addOn: "r1", variants: [] }, { addOn: "r2", maxQuantity: 3, variants: ["DUO"] }],
};
const price = (sku, extras, quantity) => priceSelection(kit, [roti, raita], { sku, extras, quantity });
const codes = (result) => result.problems.map(({ code }) => code);

test("a selection costs the serving size plus each extra times its quantity", () => {
  const one = price("DUO", [{ code: "extra-roti", quantity: 1 }]);
  assert.deepEqual([one.baseMinor, one.addOnsMinor, one.unitAmountMinor, one.problems], [49800, 3900, 53700, []]);
  assert.equal(multiplyMinor(one.unitAmountMinor, 2), 107400);
  assert.equal(price("DUO", [{ code: "extra-roti", quantity: 3 }, { code: "raita", quantity: 2 }]).unitAmountMinor, 49800 + 11700 + 5000);
  assert.equal(price("SOLO", []).unitAmountMinor, 24900, "A price is never derived from another serving size.");
});

test("impossible selections are refused with a reason", () => {
  assert.deepEqual(codes(price("NOPE", [])), ["VARIANT_UNAVAILABLE"]);
  assert.deepEqual(codes(price("OFF", [])), ["VARIANT_UNAVAILABLE"]);
  assert.deepEqual(codes(price("SOLO", [{ code: "raita", quantity: 2 }])), ["ADD_ON_UNAVAILABLE"], "Raita is only offered with two servings.");
  assert.deepEqual(codes(price("DUO", [{ code: "other", quantity: 1 }])), ["ADD_ON_UNAVAILABLE"]);
  assert.deepEqual(codes(price("DUO", [{ code: "raita", quantity: 1 }])), ["ADD_ON_QUANTITY"], "Below the smallest quantity.");
  assert.deepEqual(codes(price("DUO", [{ code: "raita", quantity: 4 }])), ["ADD_ON_QUANTITY"], "The product allows fewer than the extra does.");
  assert.deepEqual(codes(price("DUO", [{ code: "extra-roti", quantity: 1.5 }])), ["ADD_ON_QUANTITY"]);
  for (const quantity of [0, -1, 26, 1.5, Number.NaN]) assert.deepEqual(codes(price("DUO", [], quantity)), ["INVALID_QUANTITY"], String(quantity));
  assert.deepEqual(codes(priceSelection(kit, [{ ...roti, active: false }], { sku: "DUO", extras: [{ code: "extra-roti", quantity: 1 }] })), ["ADD_ON_UNAVAILABLE"]);
  assert.equal(offerLimits({ addOn: "r2", maxQuantity: 1 }, raita, "DUO"), null, "An offer below the smallest quantity can never be chosen.");
});

test("amounts are whole, safe paise", () => {
  for (const [amount, quantity] of [[-1, 1], [10.5, 1], [Number.NaN, 1], [Infinity, 1], [100, 1.5], [100, -1], [Number.MAX_SAFE_INTEGER, 2]]) {
    assert.throws(() => multiplyMinor(amount, quantity), RangeError, `${amount} × ${quantity}`);
  }
  assert.throws(() => sumMinor([Number.MAX_SAFE_INTEGER, 1]), RangeError);
  assert.equal(sumMinor([]), 0);
});

test("portions scale from the recipe, and rounding is never silent", () => {
  const scale = (amount, unit, servings, base = 2, scaling = "linear") => scaleAmount({ amount, unit, scaling }, servings, base);
  assert.deepEqual(scale(150, "g", 4), { amount: 300 });
  assert.deepEqual(scale(100, "g", 1, 3), { amount: 33.333 });
  assert.deepEqual(scale(0.1, "ml", 3, 1), { amount: 0.3 }, "No floating-point noise.");
  assert.deepEqual(scale(1, "pc", 4), { amount: 2 });
  assert.deepEqual(scale(1, "pc", 3), { amount: 2, exactAmount: 1.5 });
  assert.deepEqual(scale(1, "pack", 1), { amount: 1, exactAmount: 0.5 });
  assert.deepEqual(scale(2, "pc", 8, 2, "fixed"), { amount: 2 });
});

test("unknown nutrition stays unknown", () => {
  const recipe = { nutrition: { energyKcal: 320, proteinG: 18.25 } };
  assert.deepEqual(nutritionPerServing(recipe), { energyKcal: 320, proteinG: 18.25 });
  assert.deepEqual(nutritionPerKit(recipe, 2), { energyKcal: 640, proteinG: 36.5 });
  for (const empty of [{}, { nutrition: {} }, undefined]) assert.equal(nutritionPerServing(empty), null);
  assert.deepEqual(nutritionWithExtras(recipe, 2, [{ quantity: 3, nutrition: { energyKcal: 100 } }]), { total: { energyKcal: 940 }, incomplete: ["proteinG"] });
  assert.deepEqual(nutritionWithExtras(recipe, 1, [{ quantity: 1 }]), { total: null, incomplete: ["energyKcal", "proteinG"] });
  assert.deepEqual(nutritionWithExtras({}, 1, [{ quantity: 1, nutrition: { energyKcal: 100 } }]), { total: null, incomplete: [] });
});

test("dietary claims cannot contradict allergens or the diet type", () => {
  assert.deepEqual(dietaryConflicts({ dietType: "vegetarian", dietaryTags: ["gluten-free"], allergens: ["milk"] }), []);
  assert.equal(dietaryConflicts({ dietType: "vegetarian", dietaryTags: ["dairy-free"], allergens: ["milk"] }).length, 1);
  assert.equal(dietaryConflicts({ dietType: "egg", dietaryTags: ["vegan"], allergens: [] }).length, 1);
  assert.equal(dietaryConflicts({ dietType: "vegetarian", allergens: ["fish"] }).length, 1);
});

test("search words ignore case, accents, and filler words, and keep Indian scripts whole", () => {
  assert.deepEqual(toWords("  Palak-Paneer, KIT! "), ["palak", "paneer", "kit"]);
  assert.deepEqual(toWords("Crème Brûlée"), ["creme", "brulee"]);
  assert.deepEqual(toWords("पनीर मसाला"), ["पनीर", "मसाला"]);
  assert.deepEqual(toWords("$where .* {}"), ["where"]);
  assert.deepEqual(queryWords("the palak kit"), ["palak"]);
  assert.deepEqual(queryWords("kit"), ["kit"]);
  assert.equal(queryWords("a1 b2 c3 d4 e5 f6 g7 h8 i9 j10").length, 8);
  assert.equal(nameKey("Palak Paneer Kit"), "palak paneer");
});

test("typing mistakes are corrected within fixed limits", () => {
  const words = ["biryani", "butter", "masala", "palak", "paneer", "rice", "vegetables"];
  assert.equal(editDistance("panner", "paneer", 1), 1);
  assert.equal(editDistance("palka", "palak", 1), 1, "Two swapped letters are one mistake.");
  assert.equal(closestWord("panner", words), "paneer");
  assert.equal(closestWord("vegetbals", words), "vegetables", "Longer words allow two mistakes.");
  assert.equal(closestWord("pnr", words), null, "Short words are not corrected.");
  assert.equal(closestWord("xaneer", words), null, "The first letter must be right.");
  assert.equal(closestWord("pizza", words), null);
  for (const list of [["pack", "palak"], ["palak", "pack"]]) assert.equal(closestWord("palk", list), "palak", "The longer shared beginning wins.");
  for (const list of [["bean", "beat"], ["beat", "bean"]]) assert.equal(closestWord("beax", list), "bean", "Then the alphabet decides.");
});

test("old text values are read only when they are clear", () => {
  const entry = (label, displayValue, basis = "per_serving") => ({ label, displayValue, basis });
  assert.deepEqual(readNutrition([entry("Calories", "320 kcal"), entry("Protein", "18g")]).nutrition, { energyKcal: 320, proteinG: 18 });
  for (const list of [[entry("Calories", "120 kcal/roti")], [entry("Protein", "~18 g")], [entry("Protein", "18 g", "unspecified")], [entry("Vitality", "5 g")], [entry("Protein", "18 kcal")]]) {
    const { nutrition, problem } = readNutrition([entry("Fat", "2 g"), ...list]);
    assert.equal(nutrition, undefined);
    assert.match(problem, /not a clear amount/);
  }
  assert.deepEqual(readAllergens(["dairy", "milk", "nuts", "moon-dust"]), { codes: ["milk", "tree-nuts"], unknown: ["moon-dust"] });
});
