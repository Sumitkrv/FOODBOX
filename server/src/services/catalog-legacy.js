import { allergens } from "../utils/catalog-fields.js";
import { slugPattern } from "../models/schema-fields.js";

// Reads the catalogue as it was before recipes became their own records.

export function ingredientSlug(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  if (!slugPattern.test(slug)) throw new Error(`Cannot build a stable identifier for ingredient ${name}.`);
  return slug;
}

export const servingLabel = (servings) => servings === 1 ? "1 serving" : `${servings} servings`;

const nutrientNames = {
  calories: ["energyKcal", "kcal"], energy: ["energyKcal", "kcal"], protein: ["proteinG", "g"], carbs: ["carbsG", "g"], carbohydrates: ["carbsG", "g"],
  fat: ["fatG", "g"], fibre: ["fibreG", "g"], fiber: ["fibreG", "g"], sugar: ["sugarG", "g"], sugars: ["sugarG", "g"], sodium: ["sodiumMg", "mg"],
};

/**
 * Turns text such as "320 kcal" into numbers per serving. One value with another basis, such as
 * "120 kcal/roti" or "~900 kcal/person", makes the whole list uncertain, so none of it is used.
 */
export function readNutrition(entries, perServing = (entry) => entry.basis === "per_serving") {
  if (!entries?.length) return { problem: null };
  const nutrition = {};
  for (const entry of entries) {
    const text = String(entry.displayValue ?? entry.value ?? "").trim();
    const [field, unit] = nutrientNames[entry.label?.trim().toLowerCase()] ?? [];
    const amount = text.match(/^(\d+(?:\.\d+)?)\s*(kcal|mg|g)$/i);
    if (!field || !amount || amount[2].toLowerCase() !== unit || !perServing(entry)) {
      return { problem: `Nutrition was left out: "${entry.label} ${text}" is not a clear amount per serving.` };
    }
    nutrition[field] = Number(amount[1]);
  }
  return { nutrition, problem: null };
}

const allergenNames = {
  wheat: "gluten", dairy: "milk", eggs: "egg", nuts: "tree-nuts", nut: "tree-nuts", "tree-nut": "tree-nuts", cashew: "tree-nuts", almond: "tree-nuts",
  peanuts: "peanut", soya: "soy", soybeans: "soy", shellfish: "crustaceans", sulfites: "sulphites", mollusks: "molluscs",
};

/** Old records used free text. Codes that match nothing are returned, so that no warning disappears silently. */
export function readAllergens(codes = []) {
  const known = new Set(), unknown = [];
  for (const code of codes) {
    const match = allergens.includes(code) ? code : allergenNames[code];
    if (match) known.add(match); else unknown.push(code);
  }
  return { codes: [...known], unknown };
}
