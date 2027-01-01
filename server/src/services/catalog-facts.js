import { AddOn, Category, Ingredient, MealKit, Recipe } from "../models/index.js";
import { nameKey, toWords } from "../utils/search-words.js";

const byId = (records) => new Map(records.map((record) => [String(record._id), record]));
const unique = (values) => [...new Set(values)];

/** Loads every record that the given products point to, in one query per collection. */
export async function loadReferences(kits, session = null, { withAddOns = false } = {}) {
  // One after the other: a MongoDB transaction does not support operations at the same time.
  const find = (Model, ids) => ids.length ? Model.find({ _id: { $in: ids } }).session(session).lean() : [];
  const categories = await find(Category, kits.flatMap((kit) => kit.categories ?? []));
  const recipes = await find(Recipe, kits.map((kit) => kit.recipe).filter(Boolean));
  const addOns = withAddOns ? await find(AddOn, kits.flatMap((kit) => (kit.addOns ?? []).map(({ addOn }) => addOn))) : [];
  const ids = [...recipes, ...addOns].flatMap(({ ingredients }) => ingredients.map(({ ingredient }) => ingredient));
  const ingredients = await find(Ingredient, ids);
  return { categories: byId(categories), recipes: byId(recipes), addOns: byId(addOns), ingredients: byId(ingredients) };
}

/**
 * Allergens of a recipe together with those of its ingredients. They count as known only when
 * someone reviewed the recipe's own list. Otherwise the codes are warnings, and the list may be incomplete.
 */
export function recipeAllergens(recipe, ingredients) {
  if (!recipe) return { codes: [], reviewed: false };
  const fromIngredients = recipe.ingredients.flatMap(({ ingredient }) => ingredients.get(String(ingredient))?.allergenCodes ?? []);
  return { codes: unique([...recipe.allergenCodes ?? [], ...fromIngredients]).sort(), reviewed: Boolean(recipe.allergenReviewedAt) };
}

export function buildFacts(kit, { categories, recipes, ingredients }) {
  const recipe = kit.recipe && recipes.get(String(kit.recipe));
  const active = (kit.categories ?? []).map((id) => categories.get(String(id))).filter((category) => category?.status === "published");
  const allergens = recipeAllergens(recipe, ingredients);
  const nameWords = unique(toWords(kit.name));
  const labelWords = unique([
    ...active.map(({ name }) => name), recipe?.name, recipe?.dietType !== "unspecified" ? recipe?.dietType : "", ...recipe?.dietaryTags ?? [],
  ].flatMap(toWords));
  const textWords = [
    kit.shortDescription, kit.slug, ...recipe?.ingredients.map(({ ingredient }) => ingredients.get(String(ingredient))?.name) ?? [],
  ].flatMap(toWords);
  return {
    name: nameKey(kit.name), nameWords, labelWords, words: unique([...nameWords, ...labelWords, ...textWords]).sort(),
    categories: active.map(({ slug }) => slug),
    diet: recipe?.dietType ?? "unspecified", tags: [...recipe?.dietaryTags ?? []], spice: recipe?.spiceLevel,
    ...(recipe?.difficulty && { difficulty: recipe.difficulty }), minutes: recipe?.cookMinutes,
    allergens: allergens.codes, allergensKnown: allergens.reviewed,
  };
}

/** Rewrites the search copy of every matching product. Call it in the transaction that changed a source record. */
export async function refreshFacts(filter, session = null) {
  const kits = await MealKit.find(filter).select("slug name shortDescription categories recipe").session(session).lean();
  if (!kits.length) return 0;
  const references = await loadReferences(kits, session);
  await MealKit.bulkWrite(kits.map((kit) => ({
    updateOne: { filter: { _id: kit._id }, update: { $set: { facts: buildFacts(kit, references) } }, timestamps: false },
  })), { session: session ?? undefined, timestamps: false });
  return kits.length;
}
