import { addOns, categories, mealKits } from "../../../src/lib/data.js";
import { AddOn, Category, Ingredient, MealKit, Recipe } from "../models/index.js";
import { toBaseQuantity } from "../utils/units.js";
import { refreshFacts } from "./catalog-facts.js";
import { ingredientSlug, readNutrition, servingLabel } from "./catalog-legacy.js";
import { blockers, publicationChecklist } from "./publication.js";

// Fixtures are for development. Production catalogue records are entered and reviewed in Admin.
export function assertSeedAllowed({ environment, mongoDbName }) {
  if (environment === "production") throw new Error("Seeding is disabled in production.");
  if (/prod|live/i.test(mongoDbName ?? "")) {
    throw new Error("Seeding is disabled because the database name looks like a production database.");
  }
}

function recipeLine({ name, amount, unit }) {
  return { name, ...toBaseQuantity(amount, unit === "pcs" ? "pc" : unit) };
}

// Names and units come from the recipes. The source has no allergen or storage data, so those
// fields stay empty and `allergenReviewedAt` stays unset.
function seedIngredients() {
  const bySlug = new Map();
  for (const line of mealKits.flatMap(({ ingredients }) => ingredients)) {
    const { name, unit } = recipeLine(line);
    const slug = ingredientSlug(name);
    const known = bySlug.get(slug);
    if (known && known.baseUnit !== unit) throw new Error(`Ingredient ${name} is measured in both ${known.baseUnit} and ${unit}.`);
    if (!known) bySlug.set(slug, new Ingredient({ slug, name, baseUnit: unit }));
  }
  return bySlug;
}

function rupeesToMinor(rupees) {
  const minor = rupees * 100;
  if (!Number.isSafeInteger(rupees) || rupees < 0 || !Number.isSafeInteger(minor)) {
    throw new Error("The legacy catalog must contain whole, nonnegative rupee prices.");
  }
  return minor;
}

// The original storefront sold every kit by the serving at a linear price, starting from one
// serving. Single-serving kits keep that choice as fixed, separately stocked serving sizes.
function seedVariants(kit) {
  const servings = kit.servings === 1 ? [1, 2, 3, 4] : [kit.servings];
  return servings.map((count) => ({
    sku: `KIT-${kit.id.toUpperCase()}-${count}`, label: servingLabel(count), servings: count,
    priceMinor: rupeesToMinor(kit.price) * count / kit.servings,
  }));
}

const byId = (documents) => new Map(documents.map((document) => [document.id, document]));

/** Builds and validates every record without touching the database. `notes` lists what the source does not say. */
export async function prepareCatalogSeed({ publish = false } = {}) {
  const status = publish ? "published" : "draft";
  const notes = [];
  const categoryDocs = categories.map(({ id, name, icon, image }, index) =>
    new Category({ slug: id, name, icon, photo: { url: image, alt: name }, sortOrder: index * 10, status }));
  const categoryBySlug = new Map(categoryDocs.map((category) => [category.slug, category]));
  const ingredientBySlug = seedIngredients();
  const addOnDocs = addOns.map(({ id, name, price }) => new AddOn({ slug: id, name, priceMinor: rupeesToMinor(price) }));
  const recipeDocs = [];
  const kitDocs = mealKits.map((kit, index) => {
    const category = categoryBySlug.get(kit.category);
    if (!category) throw new Error(`Unknown category for legacy kit ${kit.id}.`);
    // For a one-serving recipe, per kit and per serving are the same amount.
    const { nutrition, problem } = readNutrition(kit.nutrition, () => kit.servings === 1);
    if (problem) notes.push({ slug: kit.id, message: problem });
    const recipe = new Recipe({
      slug: kit.id, name: kit.name, servings: kit.servings, cookMinutes: kit.cookTime, spiceLevel: kit.spiceLevel, nutrition,
      ingredients: kit.ingredients.map((line) => {
        const { name, amount, unit } = recipeLine(line);
        return { ingredient: ingredientBySlug.get(ingredientSlug(name))._id, amount, unit };
      }),
      steps: kit.instructions.map((text) => ({ text })),
    });
    recipeDocs.push(recipe);
    return new MealKit({
      slug: kit.id, name: kit.name, description: kit.description, categories: [category._id], recipe: recipe._id,
      photos: [{ url: kit.image, alt: kit.name }], configurations: seedVariants(kit), addOns: addOnDocs.map(({ _id }) => ({ addOn: _id })),
      featured: index < 4, sortOrder: index * 10, status, ...(publish && { publishedAt: new Date() }),
    });
  });
  const ingredientDocs = [...ingredientBySlug.values()];
  const all = { categoryDocs, ingredientDocs, addOnDocs, recipeDocs, kitDocs };
  await Promise.all(Object.values(all).flat().map((document) => document.validate()));

  const references = { categories: byId(categoryDocs), recipes: byId(recipeDocs), addOns: byId(addOnDocs), ingredients: byId(ingredientDocs) };
  for (const kit of kitDocs) {
    const checklist = publicationChecklist(kit, references);
    const missing = blockers(checklist);
    if (missing.length) {
      kit.status = "draft";
      kit.publishedAt = undefined;
      notes.push({ slug: kit.slug, message: `Kept as a draft: ${missing.map(({ label }) => label).join(", ")}.` });
    }
    const unknown = checklist.filter(({ ok, required }) => !ok && !required).map(({ label }) => label);
    notes.push({ slug: kit.slug, message: `Not in the source: ${unknown.join(", ")}.` });
  }
  return { ...all, notes };
}

const collections = [
  ["categories", Category, "categoryDocs"], ["ingredients", Ingredient, "ingredientDocs"], ["addOns", AddOn, "addOnDocs"],
  ["recipes", Recipe, "recipeDocs"], ["products", MealKit, "kitDocs"],
];

/** Compares the prepared records with the database and writes nothing. */
export async function compareCatalogSeed(seed) {
  const report = {};
  for (const [name, Model, key] of collections) {
    const slugs = seed[key].map(({ slug }) => slug);
    const existing = await Model.countDocuments({ slug: { $in: slugs } });
    report[name] = { created: slugs.length - existing, existing };
  }
  return report;
}

/** Inserts what is missing. A record that already exists is never changed, whoever edited it. */
export async function writeCatalogSeed(seed) {
  const report = {};
  const stored = new Map();
  const now = new Date();
  for (const [name, Model, key] of collections) {
    await Model.createIndexes();
    const documents = seed[key];
    // On a repeated run the database has older IDs than the ones prepared here.
    const real = (id) => stored.get(String(id)) ?? id;
    if (Model === Recipe) for (const { ingredients } of documents) for (const line of ingredients) line.ingredient = real(line.ingredient);
    if (Model === MealKit) {
      for (const kit of documents) {
        kit.categories = kit.categories.map(real);
        kit.recipe = real(kit.recipe);
        for (const offer of kit.addOns) offer.addOn = real(offer.addOn);
      }
    }
    const { upsertedCount } = await Model.bulkWrite(documents.map((document) => {
      const { _id, ...fields } = document.toObject({ versionKey: false });
      return { updateOne: {
        filter: { slug: fields.slug }, update: { $setOnInsert: { ...fields, __v: 0, createdAt: now, updatedAt: now } }, upsert: true, timestamps: false,
      } };
    }), { ordered: true, timestamps: false });
    const records = await Model.find({ slug: { $in: documents.map(({ slug }) => slug) } }).select("slug").lean();
    const ids = new Map(records.map(({ _id, slug }) => [slug, _id]));
    for (const { id, slug } of documents) stored.set(id, ids.get(slug));
    report[name] = { created: upsertedCount, existing: documents.length - upsertedCount };
  }
  await refreshFacts({ facts: { $exists: false } });
  return report;
}
