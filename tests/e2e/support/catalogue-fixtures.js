// The demo catalogue has no diet, difficulty, or allergen data. These records add some, so that the
// browser tests can reach every filter. All of it is made up for the tests.
import * as models from "../../../server/src/models/index.js";
import { changeStatus, saveProduct } from "../../../server/src/services/admin-products.js";
import { saveRecord } from "../../../server/src/services/admin-records.js";
import { receive, stockEverything } from "../../../server/test-support/stock.js";

export async function addTestCatalogue(actor) {
  const context = { actor, requestId: "browser-test-setup", media: null, logger: console };
  const find = (Model, slug) => Model.findOne({ slug }).lean();
  const change = async (name, Model, slug, fields) => {
    const { _id, __v } = await find(Model, slug);
    return saveRecord(name, String(_id), { ...fields, version: __v }, context);
  };
  const { AddOn, Category, Ingredient, MealKit, Recipe } = models;

  await change("recipes", Recipe, "palak-paneer", { dietType: "vegetarian", dietaryTags: ["high-protein"], difficulty: "easy", allergenCodes: ["milk"], allergensReviewed: true, storageInstructions: "Keep it in the fridge.", shelfLifeDays: 2 });
  await change("recipes", Recipe, "paneer-butter-masala", { dietType: "vegetarian", difficulty: "medium", allergenCodes: ["milk", "tree-nuts"], allergensReviewed: true });
  await change("recipes", Recipe, "jeera-rice", { dietType: "vegetarian", dietaryTags: ["vegan"], difficulty: "easy", allergensReviewed: true });
  await change("add-ons", AddOn, "extra-roti", { maxPerKit: 3, nutrition: { energyKcal: 110 }, allergenCodes: ["gluten"], allergensReviewed: true });

  const roti = await find(AddOn, "extra-roti"), paneer = await find(AddOn, "extra-paneer");
  const palak = await find(MealKit, "palak-paneer"), butter = await find(MealKit, "paneer-butter-masala");
  await saveProduct(palak._id, { version: palak.__v, photos: [{ url: "/palak-paneer.jpg", alt: "Palak paneer in a bowl" }, { url: "/roti-pack.jpg", alt: "Rotis on a plate" }] }, context);
  await saveProduct(butter._id, {
    version: butter.__v, addOns: [{ addOnId: String(roti._id), variants: [] }, { addOnId: String(paneer._id), variants: ["KIT-PANEER-BUTTER-MASALA-2"] }],
  }, context);

  const category = await saveRecord("categories", null, { slug: "test-thali", name: "Test Thalis", sortOrder: 900, state: "active" }, context);
  const spinach = await Ingredient.findOne({ active: true }).sort({ slug: 1 }).lean();
  const recipe = await saveRecord("recipes", null, {
    slug: "test-thali", name: "Test thali", servings: 2, cookMinutes: 45, spiceLevel: 4, difficulty: "hard", dietType: "non-vegetarian",
    ingredients: [{ ingredientId: String(spinach._id), amount: 1, unit: spinach.baseUnit }], steps: [{ text: "Cook the thali.", minutes: 40 }],
  }, context);
  // Tests that change a product each have their own, so they can run at the same time.
  for (const [slug, name] of [...["one", "two", "three", "four"].map((word) => [`test-thali-${word}`, `Test Thali ${word}`]), ["test-price", "Test Price Thali"], ["test-removal", "Test Removal Thali"], ["test-manage", "Test Manage Thali"], ["test-review", "Test Review Thali"], ["test-gone", "Test Gone Thali"], ["test-order-price", "Test Order Price Thali"]]) {
    const product = await saveProduct(null, {
      slug, name, description: "Only for browser tests.", categoryIds: [category.id], recipeId: recipe.id, photos: [{ url: "/family-feast.png", alt: "Dishes on a table" }],
      variants: [{ label: "For two", servings: 2, priceMinor: 49800, enabled: true }], addOns: [{ addOnId: String(roti._id), variants: [] }], sortOrder: 900,
    }, context);
    await changeStatus(product.id, product.version, "published", context);
  }
  await addTestStock(String(actor), context, category.id);
  return Category.countDocuments();
}

/** Ingredients of the inventory tests. Each test has its own, so that no other test uses up its stock. */
async function addTestStock(actor, context, categoryId) {
  const { AddOn, Ingredient } = models;
  const ingredient = (slug, name, fields = {}) => saveRecord("ingredients", null, { slug, name, baseUnit: "g", ...fields }, context);
  const extra = (slug, name, ingredients = []) => saveRecord("add-ons", null, { slug, name, priceMinor: 1500, maxPerKit: 3, ingredients }, context);
  async function meal(slug, name, { id }, sizes, addOns = []) {
    const recipe = await saveRecord("recipes", null, { slug, name, servings: 2, cookMinutes: 30, spiceLevel: 2, dietType: "non-vegetarian", ingredients: [{ ingredientId: id, amount: 100, unit: "g" }], steps: [{ text: "Cook it.", minutes: 20 }] }, context);
    const product = await saveProduct(null, {
      slug, name, description: "Only for browser tests.", categoryIds: [categoryId], recipeId: recipe.id, photos: [{ url: "/family-feast.png", alt: "Dishes on a table" }], sortOrder: 950,
      variants: sizes.map((servings) => ({ label: `For ${servings}`, servings, priceMinor: 20000 * servings, enabled: true })), addOns: addOns.map((addOnId) => ({ addOnId, variants: [] })),
    }, context);
    await changeStatus(product.id, product.version, "published", context);
  }
  // The demo add-ons do not say what they contain. Without that, nobody can tell whether they can be packed.
  const flour = await ingredient("test-flour", "Test flour");
  for (const { _id, __v } of await AddOn.find().lean()) await saveRecord("add-ons", String(_id), { ingredients: [{ ingredientId: flour.id, amount: 80, unit: "g" }], version: __v }, context);
  await stockEverything(actor);

  // 250 g: two boxes for two, or one box for four, or less with the extra.
  const herb = await ingredient("test-herb", "Test herb");
  await meal("test-stock", "Test Stock Thali", herb, [2, 4, 8], [(await extra("test-herb-bunch", "Herb bunch", [{ ingredientId: herb.id, amount: 100, unit: "g" }])).id, (await extra("test-unlisted-dip", "Unlisted dip")).id]);
  await receive(herb.id, 250, { actor });
  const berry = await ingredient("test-berry", "Test berry");
  await meal("test-quarantine", "Test Quarantine Thali", berry, [2]);
  await receive(berry.id, 5000, { actor, days: 20, reference: "BERRY-FIRST" });
  // One box only, for two customers who check out at the same time.
  const scarce = await ingredient("test-scarce", "Test scarce root");
  await meal("test-scarce", "Test Scarce Meal", scarce, [2]);
  await receive(scarce.id, 100, { actor });
  await meal("test-empty", "Test Empty Thali", await ingredient("test-empty", "Test empty shelf"), [2]);
  // Ingredients for the forms and alerts.
  await ingredient("test-saffron", "Test saffron", { displayUnit: "kg" });
  await receive((await ingredient("test-walnut", "Test walnut")).id, 1000, { actor, reference: "WALNUT-1", costMinor: 20_000 });
  const cream = await ingredient("test-cream", "Test cream", { lowStock: 500, expiryWarningDays: 7 });
  await receive(cream.id, 300, { actor, days: 3, reference: "CREAM-SOON" });
  if (!await Ingredient.exists({ slug: "test-cream", lowStockMilli: 500_000 })) throw new Error("The test limits were not saved.");
}
