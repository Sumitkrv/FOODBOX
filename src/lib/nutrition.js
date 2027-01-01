export const nutrients = [
  ["energyKcal", "Energy", "kcal"], ["proteinG", "Protein", "g"], ["carbsG", "Carbohydrates", "g"], ["fatG", "Fat", "g"],
  ["fibreG", "Fibre", "g"], ["sugarG", "Sugars", "g"], ["sodiumMg", "Sodium", "mg"],
];
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });

/** A value that nobody entered is not zero, so it gets its own text. */
export const nutrientText = (value, unit) => Number.isFinite(value) ? `${number.format(value)} ${unit}` : "Not listed";

/** The nutrients that at least one of the given lists has. */
export const listedNutrients = (...lists) => nutrients.filter(([key]) => lists.some((list) => Number.isFinite(list?.[key])));
