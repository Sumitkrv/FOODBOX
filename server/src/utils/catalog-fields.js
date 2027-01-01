export const dietTypes = ["vegetarian", "egg", "non-vegetarian", "unspecified"];
export const dietaryTags = ["vegan", "high-protein", "low-carb", "gluten-free", "dairy-free"];
export const difficulties = ["easy", "medium", "hard"];
// Set by the kitchen on a recipe. A recipe without one is "not listed", never guessed.
export const cuisines = ["north-indian", "south-indian", "west-indian", "east-indian", "indo-chinese", "continental", "other"];
export const catalogStatuses = ["draft", "published", "archived"];
// A fixed list, so that "milk" and "dairy" can never be recorded as two different allergens.
export const allergens = [
  "gluten", "crustaceans", "egg", "fish", "peanut", "tree-nuts", "soy", "milk",
  "sulphites", "mustard", "sesame", "celery", "lupin", "molluscs",
];
// Amounts per serving of a recipe, or per unit of an add-on. A missing value means unknown, never zero.
export const nutrients = ["energyKcal", "proteinG", "carbsG", "fatG", "fibreG", "sugarG", "sodiumMg"];
export const maxPriceMinor = 100_000_000;
export const maxServings = 20;
export const maxAddOnQuantity = 10;
export const maxKitQuantity = 25;
export const maxPhotos = 8;

const tagConflicts = {
  "gluten-free": ["gluten"],
  "dairy-free": ["milk"],
  vegan: ["milk", "egg", "fish", "crustaceans", "molluscs"],
};

/** Returns a message for every dietary claim that the diet type or allergens contradict. */
export function dietaryConflicts({ dietType, dietaryTags: tags = [], allergens: codes = [] }) {
  const problems = [];
  if (tags.includes("vegan") && dietType !== "vegetarian") problems.push("A vegan recipe must be classified as vegetarian.");
  if (dietType === "vegetarian" && codes.some((code) => ["egg", "fish", "crustaceans", "molluscs"].includes(code))) {
    problems.push("A vegetarian recipe cannot contain egg, fish, crustaceans, or molluscs.");
  }
  for (const [tag, blocked] of Object.entries(tagConflicts)) {
    const found = tags.includes(tag) ? blocked.filter((code) => codes.includes(code)) : [];
    if (found.length) problems.push(`"${tag}" contradicts the listed allergens: ${found.join(", ")}.`);
  }
  return problems;
}

/** The lowest price of the serving sizes that are offered. */
export function lowestPrice(configurations) {
  const prices = configurations.filter((configuration) => configuration?.enabled).map(({ priceMinor }) => priceMinor);
  return prices.length ? Math.min(...prices) : 0;
}
