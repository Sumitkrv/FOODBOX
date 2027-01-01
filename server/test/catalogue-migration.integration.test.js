import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { categories as seedCategories, mealKits } from "../../src/lib/data.js";
import { needsMongo, startApi } from "../test-support/api.js";

const run = promisify(execFile);
const savedAt = new Date("2026-01-02T03:04:05Z");

// A product as it was stored before recipes and add-ons became their own records.
const oldKit = (category, slug, fields = {}) => ({
  _id: new mongoose.Types.ObjectId(), slug, category, name: slug.replaceAll("-", " "), description: `${slug} recipe`, image: `/${slug}.jpg`, gallery: ["/side.jpg"],
  cookTimeMinutes: 20, spiceLevel: 2, currency: "INR", featured: false, status: "published", recipeVersion: 3, recipeServings: 2,
  ingredients: [{ name: "Spinach puree", amount: 300, unit: "g" }, { name: "Paneer cubes", amount: 200, unit: "g" }], instructions: ["Blanch.", "Simmer."],
  nutrition: [{ label: "Calories", displayValue: "320 kcal", basis: "per_serving" }], allergenCodes: ["dairy"], allergenReviewedAt: savedAt,
  dietType: "vegetarian", dietaryTags: ["high-protein"], available: true, catalogPriceMinor: 49800, ratingAverage: 0, ratingCount: 0,
  configurations: [{ sku: `KIT-${slug.toUpperCase()}`, servings: 2, priceMinor: 49800, enabled: true, stockQuantity: 7 }],
  addOns: [{ code: "extra-roti", name: "Extra Roti", priceMinor: 3900, enabled: true }], createdAt: savedAt, updatedAt: savedAt, __v: 4, ...fields,
});

test("moving an older catalogue, and seeding a new one", needsMongo, async (t) => {
  const api = await startApi(t, "migration");
  const { db } = mongoose.connection;
  const { AddOn, Category, Ingredient, MealKit, Recipe } = api.models;
  const script = async (name, ...options) => {
    const env = { ...process.env, ...api.settings, NODE_ENV: "test" };
    try {
      const { stdout } = await run(process.execPath, [`scripts/${name}.js`, ...options], { env });
      return { code: 0, output: stdout };
    } catch (error) {
      return { code: error.code, output: error.stdout + error.stderr };
    }
  };
  const snapshot = async () => {
    const names = ["mealkits", "categories", "recipes", "ingredients", "addons", "legacycatalogrecords"];
    return Promise.all(names.map((name) => db.collection(name).find().sort({ _id: 1 }).toArray()));
  };
  const category = { _id: new mongoose.Types.ObjectId(), slug: "paneer", name: "Paneer Kits", icon: "", image: "/paneer.jpg", sortOrder: 0, status: "published", createdAt: savedAt, updatedAt: savedAt };

  await t.test("a preview reports the work and writes nothing", async () => {
    await db.collection("categories").insertOne(category);
    await db.collection("mealkits").insertMany([
      oldKit(category._id, "palak-paneer"),
      oldKit(category._id, "paneer-special", { addOns: [{ code: "extra-roti", name: "Extra Roti", priceMinor: 4900, enabled: true }], nutrition: [{ label: "Calories", displayValue: "~900 kcal", basis: "per_serving" }] }),
      oldKit(category._id, "mystery-kit", { allergenCodes: ["dairy", "moon-dust"] }),
      oldKit(category._id, "early-kit", { __v: undefined, recipeVersion: undefined, configurations: [{ sku: "KIT-EARLY-KIT", servings: 1, priceMinor: 9900, enabled: true }], addOns: [] }),
      oldKit(category._id, "unit-clash", { ingredients: [{ name: "Spinach puree", amount: 1, unit: "pc" }] }),
    ].map(({ __v, recipeVersion, ...kit }) => ({ ...kit, ...(__v !== undefined && { __v }), ...(recipeVersion !== undefined && { recipeVersion }) })));
    await db.collection("mealkits").createIndex({ status: 1, catalogPriceMinor: 1, slug: 1 });
    const before = await snapshot();
    const { code, output } = await script("migrate-catalog");
    assert.equal(code, 1, "One kit cannot be converted, and the exit code says so.");
    assert.match(output, /Kits to convert: 4/);
    assert.match(output, /unit-clash: Spinach puree is measured in pc, but the ingredient uses g/);
    assert.match(output, /4 recipes, 2 ingredients, 2 add-ons/, "Shared records are counted once.");
    assert.match(output, /Nothing was written/);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("applying keeps IDs, prices, and dates, and copies the old records", async () => {
    const old = await db.collection("mealkits").findOne({ slug: "palak-paneer" });
    const { output } = await script("migrate-catalog", "--apply");
    assert.match(output, /Kits converted: 4/);
    assert.match(output, /4 recipes, 2 ingredients, 2 add-ons/, "The preview promised the same.");
    assert.match(output, /Old indexes removed: 1/);
    const kit = await MealKit.findOne({ slug: "palak-paneer" }).lean();
    assert.deepEqual([String(kit._id), kit.status, kit.createdAt, kit.updatedAt, kit.__v], [String(old._id), "published", savedAt, savedAt, 5]);
    assert.deepEqual(kit.configurations.map(({ sku, label, servings, priceMinor, stockQuantity }) => [sku, label, servings, priceMinor, stockQuantity]), [["KIT-PALAK-PANEER", "2 servings", 2, 49800, undefined]]);
    assert.deepEqual(kit.photos.map(({ url }) => url), ["/palak-paneer.jpg", "/side.jpg"]);
    for (const name of ["ingredients", "instructions", "nutrition", "category", "image", "gallery", "recipeServings", "allergenCodes"]) assert.equal(kit[name], undefined, name);
    const recipe = await Recipe.findById(kit.recipe).lean();
    assert.deepEqual([recipe.servings, recipe.revision, recipe.steps.map(({ text }) => text), recipe.nutrition, recipe.allergenCodes, recipe.allergenReviewedAt], [2, 3, ["Blanch.", "Simmer."], { energyKcal: 320 }, ["milk"], savedAt]);
    assert.deepEqual((await Ingredient.find().sort({ slug: 1 }).lean()).map(({ slug, baseUnit }) => [slug, baseUnit]), [["paneer-cubes", "g"], ["spinach-puree", "g"]]);
    assert.deepEqual((await Category.findOne().lean()).photo, { url: "/paneer.jpg", alt: "Paneer Kits" });
    assert.deepEqual((await db.collection("legacycatalogrecords").findOne({ _id: `mealkits:${old._id}` })).record, old);
  });

  await t.test("nothing is guessed: other prices, unclear nutrition, and unknown allergens", async () => {
    assert.deepEqual((await AddOn.find().sort({ slug: 1 }).lean()).map(({ slug, priceMinor }) => [slug, priceMinor]), [["extra-roti", 3900], ["extra-roti-paneer-special", 4900]]);
    const read = async (slug) => (await fetch(`${api.base}/products/${slug}`)).json();
    const special = (await read("paneer-special")).data;
    assert.deepEqual([special.addOns.map(({ priceMinor }) => priceMinor), special.nutritionPerServing], [[4900], null]);
    assert.equal((await read("mystery-kit")).error.code, "PRODUCT_NOT_FOUND", "It waits as a draft until someone enters the allergen again.");
    const mystery = await MealKit.findOne({ slug: "mystery-kit" }).lean();
    assert.deepEqual([mystery.status, (await Recipe.findById(mystery.recipe).lean()).allergenReviewedAt], ["draft", undefined]);
    assert.deepEqual((await read("early-kit")).data.variants.map(({ label, available }) => [label, available]), [["1 serving", false]], "Stock that was never recorded counts as none.");
    assert.ok((await db.collection("mealkits").findOne({ slug: "unit-clash" })).instructions, "The kit with an error is unchanged.");
    const { data } = await (await fetch(`${api.base}/products?q=spinach`)).json();
    assert.deepEqual(data.map(({ slug }) => slug).sort(), ["early-kit", "palak-paneer", "paneer-special"]);
  });

  await t.test("a second run changes nothing", async () => {
    await db.collection("mealkits").deleteOne({ slug: "unit-clash" });
    const before = await snapshot();
    const { code, output } = await script("migrate-catalog", "--apply");
    assert.equal(code, 0, output);
    assert.match(output, /Kits converted: 0/);
    assert.match(output, /Categories updated: 0/);
    assert.match(output, /products refreshed: 0/);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test("old kit counts are copied and removed, and are never turned into ingredients", async () => {
    const old = await db.collection("mealkits").findOne({ slug: "palak-paneer" });
    await db.collection("mealkits").updateOne({ _id: old._id }, { $set: { available: true, "configurations.0.stockQuantity": 7 } });
    // A record with the old fields still opens and saves.
    const kit = await MealKit.findOne({ slug: "palak-paneer" });
    kit.featured = !kit.featured;
    await kit.save();
    const before = await snapshot();
    const preview = await script("migrate-inventory");
    assert.match(preview.output, /palak-paneer: KIT-PALAK-PANEER had 7[^]*Nothing was written/);
    assert.deepEqual(await snapshot(), before);
    assert.equal((await script("migrate-inventory", "--apply")).code, 0);
    const now = await db.collection("mealkits").findOne({ slug: "palak-paneer" });
    assert.deepEqual([now.available, now.configurations[0].stockQuantity, now.configurations[0].priceMinor], [undefined, undefined, 49800]);
    const kept = () => db.collection("legacystockcounts").find().toArray();
    assert.deepEqual((await kept()).map(({ slug, counts }) => [slug, counts]), [["palak-paneer", [{ sku: "KIT-PALAK-PANEER", stockQuantity: 7 }]]]);
    const saved = await kept();
    assert.match((await script("migrate-inventory", "--apply")).output, /cleaned: 0/);
    assert.deepEqual(await kept(), saved);
    assert.equal(await db.collection("stockbatches").countDocuments(), 0);
  });

  await t.test("seeding adds what is missing and never touches an existing record", async () => {
    await MealKit.updateOne({ slug: "palak-paneer" }, { $set: { name: "Name chosen by an admin" } });
    const existing = await MealKit.find().sort({ _id: 1 }).lean();
    const before = await snapshot();
    assert.match((await script("seed-catalog", "--dry-run")).output, /Nothing was written/);
    assert.deepEqual(await snapshot(), before);
    const first = await script("seed-catalog", "--publish-demo");
    assert.equal(first.code, 0, first.output);
    assert.deepEqual(await MealKit.find({ _id: { $in: existing.map(({ _id }) => _id) } }).sort({ _id: 1 }).lean(), existing);
    assert.equal(await Category.countDocuments({ slug: { $in: seedCategories.map(({ id }) => id) } }), seedCategories.length);
    for (const { id, price, servings } of mealKits.filter(({ id }) => !existing.some(({ slug }) => slug === id))) {
      const kit = await MealKit.findOne({ slug: id }).lean();
      assert.deepEqual([kit.configurations[0].priceMinor, kit.configurations[0].servings], [price * 100, servings === 1 ? 1 : servings], id);
      assert.ok(await Recipe.exists({ _id: kit.recipe, allergenReviewedAt: { $exists: false } }), "The source has no reviewed allergens.");
    }
    const after = await snapshot();
    assert.equal((await script("seed-catalog", "--publish-demo")).code, 0);
    assert.deepEqual(await snapshot(), after);
    for (const env of [{ NODE_ENV: "production" }, { MONGODB_DB_NAME: "foodbox_live" }]) {
      await assert.rejects(run(process.execPath, ["scripts/seed-catalog.js"], { env: { ...process.env, ...api.settings, ...env } }));
    }
  });

  await t.test("the image clean-up lists unused files and needs the image service to remove them", async () => {
    await api.models.MediaAsset.collection.insertOne({ provider: "cloudinary", publicId: "foodbox/old", state: "ready", originalName: "forgotten.png", createdAt: savedAt, updatedAt: savedAt });
    assert.match((await script("clean-media")).output, /for a day: 1\n {2}forgotten\.png/);
    const { code, output } = await script("clean-media", "--apply");
    assert.equal(code, 1);
    assert.match(output, /Set the Cloudinary settings first/);
    assert.equal(await api.models.MediaAsset.countDocuments(), 1);
  });
});
