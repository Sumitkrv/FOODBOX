// Turns saved catalogue records into form text and form text into requests. The API checks everything again.
import { nutrients } from "./nutrition.js";
import { parseRupees, rupeesInput } from "./money.js";

/** "Extra Roti (4 pcs)" becomes "extra-roti-4-pcs". */
export const toSlug = (name) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-$/, "");
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const counted = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const orNull = (text) => text.trim() || null;
export const wholeNumber = (text) => /^\d{1,9}$/.test(String(text).trim()) ? Number(text) : null;
const decimal = (text) => /^\d{1,6}(\.\d{1,3})?$/.test(String(text).trim()) ? Number(text) : null;

export function checkNames(form) {
  return {
    ...(!form.name.trim() && { name: "Enter a name." }),
    ...(!slugPattern.test(form.slug) && { slug: "Use lowercase letters, digits, and single hyphens." }),
  };
}
export const checkWhole = (text, min, max, message) => { const value = wholeNumber(text); return value === null || value < min || value > max ? message : null; };
export const checkPrice = (text, { required = true } = {}) => {
  if (!required && !text.trim()) return null;
  return parseRupees(text) === null ? "Enter rupees with at most two decimals, such as 498 or 498.50." : null;
};
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Only the fields that differ from the saved record. */
export function changedBody(body, before) {
  const changed = Object.fromEntries(Object.entries(body).filter(([name, value]) => !same(value, before[name])));
  // The API ends an allergen review when the food changes. A review that was repeated for this change must be sent again.
  if (body.allergensReviewed && (changed.ingredients || changed.allergenCodes)) changed.allergensReviewed = true;
  return changed;
}

/** Leaves out the entries without a message. */
export const problems = (entries) => Object.fromEntries(Object.entries(entries).filter(([, message]) => message));

export const nutritionForm = (values = {}) => Object.fromEntries(nutrients.map(([key]) => [key, values[key] === undefined ? "" : String(values[key])]));
/** An empty field stays unknown. It is not sent as zero. */
export const nutritionBody = (form) => Object.fromEntries(Object.entries(form).filter(([, text]) => text.trim()).map(([key, text]) => [key, Number(text)]));
export const checkNutrition = (form) => Object.fromEntries(Object.entries(form).filter(([, text]) => text.trim() && decimal(text) === null).map(([key]) => [`nutrition.${key}`, "Enter a number, or leave it empty."]));

const unitChoices = { g: [["g", "g"], ["kg", "kg"]], ml: [["ml", "ml"], ["l", "l"]], pc: [["pc", "pieces"]], pack: [["pack", "packs"]] };
export const unitsFor = (baseUnit) => unitChoices[baseUnit] ?? [];
export const baseUnits = [["g", "Grams"], ["ml", "Millilitres"], ["pc", "Pieces"], ["pack", "Packs"]];

/** A picture is an uploaded asset or an address on this website. */
export const photoForm = (photo) => ({ ...(photo.assetId && { assetId: photo.assetId }), url: photo.url, alt: photo.alt ?? "" });
export const photoBody = ({ assetId, url, alt }) => ({ ...(assetId ? { assetId } : { url }), alt: alt.trim() });

/* ---------- Recipes ---------- */

export function recipeForm(recipe) {
  const text = (value) => value === undefined || value === null ? "" : String(value);
  return {
    name: recipe?.name ?? "", slug: recipe?.slug ?? "", description: recipe?.description ?? "", servings: text(recipe?.servings ?? 2),
    ingredients: (recipe?.ingredients ?? []).map(({ ingredientId, name, amount, unit, note, scaling }) => ({ ingredientId, name, baseUnit: unit, amount: String(amount), unit, note: note ?? "", scaling: scaling ?? "linear" })),
    steps: (recipe?.steps ?? []).map((step, index) => ({ key: `saved-${index}`, text: step.text, minutes: text(step.minutes), note: step.note ?? "", photo: step.photo })),
    equipment: (recipe?.equipment ?? []).join("\n"), prepMinutes: text(recipe?.prepMinutes), cookMinutes: text(recipe?.cookMinutes), difficulty: recipe?.difficulty ?? "", cuisine: recipe?.cuisine ?? "",
    spiceLevel: text(recipe?.spiceLevel ?? 1), dietType: recipe?.dietType ?? "unspecified", dietaryTags: recipe?.dietaryTags ?? [], nutrition: nutritionForm(recipe?.nutrition),
    allergenCodes: recipe?.allergenCodes ?? [], allergensReviewed: recipe?.allergensReviewed ?? false, crossContactNote: recipe?.crossContactNote ?? "",
    storageInstructions: recipe?.storageInstructions ?? "", shelfLifeDays: text(recipe?.shelfLifeDays),
  };
}

export function recipeBody(form) {
  return {
    slug: form.slug, name: form.name.trim(), description: orNull(form.description), servings: Number(form.servings),
    ingredients: form.ingredients.map(({ ingredientId, amount, unit, note, scaling }) => ({ ingredientId, amount: Number(amount), unit, scaling, ...(note.trim() && { note: note.trim() }) })),
    steps: form.steps.map(({ text, minutes, note, photo }) => ({
      text: text.trim(), ...(minutes.trim() && { minutes: Number(minutes) }), ...(note.trim() && { note: note.trim() }),
      ...(photo && { photo: photoBody(photoForm(photo)) }),
    })),
    equipment: form.equipment.split("\n").map((line) => line.trim()).filter(Boolean), prepMinutes: wholeNumber(form.prepMinutes), cookMinutes: Number(form.cookMinutes),
    difficulty: form.difficulty || null, cuisine: form.cuisine || null, spiceLevel: Number(form.spiceLevel), dietType: form.dietType, dietaryTags: form.dietaryTags, nutrition: nutritionBody(form.nutrition),
    allergenCodes: form.allergenCodes, allergensReviewed: form.allergensReviewed, crossContactNote: orNull(form.crossContactNote),
    storageInstructions: orNull(form.storageInstructions), shelfLifeDays: wholeNumber(form.shelfLifeDays),
  };
}

export function recipeProblems(form) {
  const optional = (text, min, max, message) => text.trim() ? checkWhole(text, min, max, message) : null;
  return {
    ...checkNames(form), ...checkNutrition(form.nutrition),
    ...problems({
      servings: checkWhole(form.servings, 1, 20, "Enter 1 to 20 servings."), cookMinutes: checkWhole(form.cookMinutes, 1, 480, "Enter 1 to 480 minutes."),
      prepMinutes: optional(form.prepMinutes, 0, 480, "Enter 0 to 480 minutes, or leave it empty."), shelfLifeDays: optional(form.shelfLifeDays, 1, 730, "Enter 1 to 730 days, or leave it empty."),
      ingredients: form.ingredients.length ? null : "Add at least one ingredient.", steps: form.steps.length ? null : "Add at least one step.",
      ...Object.fromEntries(form.ingredients.map(({ amount }, index) => [`ingredients.${index}.amount`, decimal(amount) > 0 ? null : "Enter an amount above zero."])),
      ...Object.fromEntries(form.steps.flatMap(({ text, minutes }, index) => [
        [`steps.${index}.text`, text.trim() ? null : "Describe this step."], [`steps.${index}.minutes`, optional(minutes, 1, 480, "Enter 1 to 480 minutes.")],
      ])),
    }),
  };
}

/* ---------- Products ---------- */

export function productForm(product) {
  return {
    name: product?.name ?? "", slug: product?.slug ?? "", shortDescription: product?.shortDescription ?? "", description: product?.description ?? "",
    categoryIds: product?.categories.map(({ id }) => id) ?? [], photos: (product?.photos ?? []).map(photoForm),
    recipe: product?.recipe ?? null,
    variants: (product?.variants ?? []).map(({ id, label, servings, priceMinor, compareAtMinor, enabled }) => ({
      key: id, id, label, servings: String(servings), price: rupeesInput(priceMinor), compareAt: rupeesInput(compareAtMinor), enabled,
    })),
    addOns: (product?.addOns ?? []).map(({ addOnId, name, priceMinor, maxPerKit, active, maxQuantity, variants }) => ({ addOnId, name, priceMinor, maxPerKit, active, maxQuantity: maxQuantity ? String(maxQuantity) : "", variants })),
    featured: product?.featured ?? false, sortOrder: String(product?.sortOrder ?? 0),
  };
}

export function productBody(form) {
  const kept = new Set(form.variants.map(({ id }) => id));
  return {
    slug: form.slug, name: form.name.trim(), shortDescription: orNull(form.shortDescription), description: orNull(form.description), categoryIds: form.categoryIds,
    photos: form.photos.map(photoBody), recipeId: form.recipe?.id ?? null,
    variants: form.variants.map(({ id, label, servings, price, compareAt, enabled }) => ({
      ...(id && { id }), label: label.trim(), servings: Number(servings), priceMinor: parseRupees(price), compareAtMinor: compareAt.trim() ? parseRupees(compareAt) : null, enabled,
    })),
    addOns: form.addOns.map(({ addOnId, maxQuantity, variants }) => ({ addOnId, maxQuantity: wholeNumber(maxQuantity), variants: variants.filter((id) => kept.has(id)) })),
    featured: form.featured, sortOrder: Number(form.sortOrder),
  };
}

export function productProblems(form) {
  const labels = form.variants.map(({ label }) => label.trim().toLowerCase());
  return {
    ...checkNames(form),
    ...problems({
      sortOrder: checkWhole(form.sortOrder, 0, 10_000, "Enter a whole number from 0 to 10000."),
      ...Object.fromEntries(form.variants.flatMap(({ label, servings, price, compareAt }, index) => [
        [`variants.${index}.label`, !label.trim() ? "Name this size, for example “2 servings”." : labels.indexOf(labels[index]) !== index ? "Another size already has this name." : null],
        [`variants.${index}.servings`, checkWhole(servings, 1, 20, "Enter 1 to 20.")], [`variants.${index}.priceMinor`, checkPrice(price)],
        [`variants.${index}.compareAtMinor`, checkPrice(compareAt, { required: false }) ?? (compareAt.trim() && parseRupees(compareAt) <= parseRupees(price) ? "It must be higher than the price." : null)],
      ])),
      ...Object.fromEntries(form.addOns.map(({ maxQuantity, maxPerKit }, index) => [
        `addOns.${index}.maxQuantity`, maxQuantity.trim() ? checkWhole(maxQuantity, 1, maxPerKit, `Enter 1 to ${maxPerKit}, or leave it empty.`) : null,
      ])),
    }),
  };
}
