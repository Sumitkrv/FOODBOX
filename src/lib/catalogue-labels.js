// Codes and their English names. A unit test compares the codes with the ones the API accepts.
export const spiceLabels = ["Mild", "Light", "Medium", "Hot", "Extra Hot"];
export const dietaryTags = [
  ["vegan", "Vegan"], ["high-protein", "High protein"], ["low-carb", "Low carb"], ["gluten-free", "Gluten-free"], ["dairy-free", "Dairy-free"],
];
export const diets = [["vegetarian", "Vegetarian"], ["egg", "Contains egg"], ["non-vegetarian", "Non-vegetarian"]];
export const difficulties = [["easy", "Easy"], ["medium", "Medium"], ["hard", "Challenging"]];
export const cuisines = [["north-indian", "North Indian"], ["south-indian", "South Indian"], ["west-indian", "West Indian"], ["east-indian", "East Indian"], ["indo-chinese", "Indo-Chinese"], ["continental", "Continental"], ["other", "Other"]];
export const allergens = [
  ["gluten", "Gluten"], ["crustaceans", "Crustaceans"], ["egg", "Egg"], ["fish", "Fish"], ["peanut", "Peanut"], ["soy", "Soy"], ["milk", "Milk"],
  ["tree-nuts", "Tree nuts"], ["celery", "Celery"], ["mustard", "Mustard"], ["sesame", "Sesame"], ["sulphites", "Sulphites"], ["lupin", "Lupin"], ["molluscs", "Molluscs"],
];
/** Why something cannot be ordered. "Not confirmed" is a different answer from "sold out". */
export const availabilityText = (state) => state === "UNKNOWN" ? "Availability not confirmed" : "Currently unavailable";
export const labelOf = (pairs, code) => pairs.find(([value]) => value === code)?.[1] ?? String(code).replaceAll("-", " ");
export const labelsOf = (pairs, codes = []) => codes.map((code) => labelOf(pairs, code)).join(", ");
