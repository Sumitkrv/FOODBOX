import assert from "node:assert/strict";
import { test } from "node:test";
import { changedBody, nutritionBody, nutritionForm, productBody, productForm, productProblems, recipeBody, recipeForm, recipeProblems, toSlug } from "../../src/lib/admin-forms.js";
import { parseRupees, priceText, rupeesInput } from "../../src/lib/money.js";

test("rupees typed by an administrator become exact paise", () => {
  for (const [text, minor] of [["498", 49800], ["498.5", 49850], ["498.05", 49805], ["1.15", 115], ["0", 0], [" 39 ", 3900]]) assert.equal(parseRupees(text), minor, text);
  for (const text of ["", "-1", "1.234", "1,000", "1e3", "abc", "."]) assert.equal(parseRupees(text), null, text);
  for (const minor of [0, 5, 115, 49800, 49850]) assert.equal(parseRupees(rupeesInput(minor)), minor);
  assert.equal(rupeesInput(undefined), "");
  assert.equal(priceText(53700), "₹537.00");
});

test("an empty nutrition field stays unknown and is not sent as zero", () => {
  const form = nutritionForm({ energyKcal: 320, fatG: 0 });
  assert.equal(form.proteinG, "");
  assert.deepEqual(nutritionBody(form), { energyKcal: 320, fatG: 0 });
});

test("only changed fields are sent, and a repeated allergen review goes with the new ingredients", () => {
  const before = { name: "Dal", ingredients: [1], allergensReviewed: true };
  assert.deepEqual(changedBody({ ...before, name: "Dal Tadka" }, before), { name: "Dal Tadka" });
  assert.deepEqual(changedBody({ ...before, ingredients: [1, 2] }, before), { ingredients: [1, 2], allergensReviewed: true });
  assert.deepEqual(changedBody({ ...before, ingredients: [1, 2], allergensReviewed: false }, before), { ingredients: [1, 2], allergensReviewed: false });
  assert.deepEqual(changedBody(before, before), {});
});

test("a name becomes an address name", () => {
  assert.equal(toSlug("Extra Roti (4 pcs)"), "extra-roti-4-pcs");
  assert.equal(toSlug("  Dal & Rice  "), "dal-rice");
  assert.equal(toSlug("पनीर"), "");
});

const product = {
  name: "Dal", slug: "dal", categories: [{ id: "c1", name: "Dal Kits" }], photos: [{ url: "/dal.jpg", alt: "Dal" }], recipe: { id: "r1" }, featured: false, sortOrder: 0,
  variants: [{ id: "KIT-DAL-2", label: "For two", servings: 2, priceMinor: 49850, enabled: true }],
  addOns: [{ addOnId: "a1", name: "Roti", priceMinor: 3900, maxPerKit: 3, active: true, variants: ["KIT-DAL-2", "KIT-GONE"] }],
};

test("a saved product turns into a form and back, and keeps the ID of its size", () => {
  const form = productForm(product);
  assert.equal(form.variants[0].price, "498.50");
  assert.deepEqual(productProblems(form), {});
  const body = productBody(form);
  assert.deepEqual(body.variants, [{ id: "KIT-DAL-2", label: "For two", servings: 2, priceMinor: 49850, compareAtMinor: null, enabled: true }]);
  assert.deepEqual(body.addOns, [{ addOnId: "a1", maxQuantity: null, variants: ["KIT-DAL-2"] }], "a removed size also leaves the add-on");
  assert.equal(body.shortDescription, null);
});

test("problems in a product form name the exact field", () => {
  const form = productForm(product);
  form.slug = "Not OK";
  form.variants.push({ label: "for two", servings: "0", price: "12.345", compareAt: "1", enabled: true });
  form.addOns[0].maxQuantity = "4";
  assert.deepEqual(Object.keys(productProblems(form)).sort(), ["addOns.0.maxQuantity", "slug", "variants.1.label", "variants.1.priceMinor", "variants.1.servings"]);
  form.variants[1] = { label: "Four", servings: "4", price: "900", compareAt: "900", enabled: true };
  assert.match(productProblems(form)["variants.1.compareAtMinor"], /higher than the price/);
});

test("a recipe form keeps the order of its lines and steps", () => {
  const recipe = {
    name: "Dal", slug: "dal", servings: 2, cookMinutes: 20, spiceLevel: 2, dietType: "vegetarian", dietaryTags: [], allergenCodes: [], allergensReviewed: true, nutrition: { energyKcal: 300 },
    ingredients: [{ ingredientId: "i1", name: "Lentils", amount: 200, unit: "g", scaling: "linear" }, { ingredientId: "i2", name: "Salt", amount: 1, unit: "pack", scaling: "fixed" }],
    steps: [{ text: "Wash.", minutes: 2 }, { text: "Cook." }],
  };
  const form = recipeForm(recipe);
  assert.deepEqual(recipeProblems(form), {});
  form.steps.reverse();
  const body = recipeBody(form);
  assert.deepEqual(body.steps, [{ text: "Cook." }, { text: "Wash.", minutes: 2 }]);
  assert.deepEqual(body.ingredients[1], { ingredientId: "i2", amount: 1, unit: "pack", scaling: "fixed" });
  assert.equal(body.prepMinutes, null);
  assert.deepEqual(Object.keys(recipeProblems({ ...form, ingredients: [], cookMinutes: "0", nutrition: { energyKcal: "a lot" } })).sort(), ["cookMinutes", "ingredients", "nutrition.energyKcal"]);
});
