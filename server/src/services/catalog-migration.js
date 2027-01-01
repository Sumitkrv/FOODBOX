import mongoose from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { AddOn, Category, Ingredient, MealKit, Recipe } from "../models/index.js";
import { buildFacts, loadReferences } from "./catalog-facts.js";
import { ingredientSlug, readAllergens, readNutrition, servingLabel } from "./catalog-legacy.js";
import { blockers, publicationChecklist } from "./publication.js";
import { reviewStats } from "./reviews.js";

const backupCollection = "legacycatalogrecords";
// Indexes on fields that moved to the recipe, and the old rule that allowed only one draft without serving sizes.
const oldIndexes = {
  mealkits: [
    "configurations.sku_1", "status_1_slug_1", "status_1_category_1_slug_1", "status_1_featured_1_slug_1", "status_1_available_1_slug_1", "status_1_dietType_1_slug_1",
    "status_1_dietaryTags_1_slug_1", "status_1_catalogPriceMinor_1_slug_1", "status_1_catalogPriceMinor_-1_slug_1", "status_1_cookTimeMinutes_1_slug_1",
    "status_1_ratingAverage_-1_slug_1", "status_1_createdAt_-1_slug_1", "name_text_description_text",
  ],
};
class Undo extends Error {}

async function backUp(collection, record, session) {
  await mongoose.connection.collection(backupCollection).updateOne({ _id: `${collection}:${record._id}` }, {
    $setOnInsert: { collection, record, savedAt: new Date() },
  }, { upsert: true, session });
}

async function ingredientFor(line, session, created) {
  const slug = ingredientSlug(line.name);
  const known = (line.ingredient && await Ingredient.findById(line.ingredient).session(session)) ?? await Ingredient.findOne({ slug }).session(session);
  if (known) {
    if (known.baseUnit !== line.unit) throw new Error(`${line.name} is measured in ${line.unit}, but the ingredient uses ${known.baseUnit}.`);
    return known._id;
  }
  const ingredient = new Ingredient({ slug, name: line.name, baseUnit: line.unit });
  await ingredient.save({ session });
  created.ingredients.push({ record: ingredient, label: slug });
  return ingredient._id;
}

/** Links an old offer to a shared add-on. A kit with its own price gets its own add-on, so no price changes. */
async function addOnFor(offer, kit, session, created) {
  const known = (offer.addOn && await AddOn.findById(offer.addOn).session(session)) ?? await AddOn.findOne({ slug: offer.code }).session(session);
  if (known && known.priceMinor === offer.priceMinor && known.name === offer.name) return known._id;
  const slug = known ? `${offer.code}-${kit.slug}`.slice(0, 80).replace(/-$/, "") : offer.code;
  const own = await AddOn.findOne({ slug }).session(session);
  if (own) return own._id;
  const addOn = new AddOn({ slug, name: offer.name, priceMinor: offer.priceMinor });
  await addOn.save({ session });
  created.addOns.push({ record: addOn, label: known ? `${slug} (this kit had another name or price)` : slug });
  return addOn._id;
}

async function convertKit(kit, session, created, notes) {
  const lines = new Map();
  for (const line of kit.ingredients ?? []) {
    const id = String(await ingredientFor(line, session, created));
    lines.set(id, { ingredient: id, amount: (lines.get(id)?.amount ?? 0) + line.amount, unit: line.unit });
  }
  const { nutrition, problem } = readNutrition(kit.nutrition);
  if (problem) notes.push(problem);
  const { codes, unknown } = readAllergens(kit.allergenCodes);
  if (unknown.length) notes.push(`Allergens to enter again by hand: ${unknown.join(", ")}.`);

  const slug = await Recipe.exists({ slug: kit.slug }).session(session) ? `${kit.slug}-recipe`.slice(0, 80) : kit.slug;
  const recipe = new Recipe({
    slug, name: kit.name, servings: kit.recipeServings, ingredients: [...lines.values()], steps: kit.instructions.map((text) => ({ text })),
    prepMinutes: kit.prepTimeMinutes, cookMinutes: kit.cookTimeMinutes, difficulty: kit.difficulty, spiceLevel: kit.spiceLevel,
    dietType: kit.dietType ?? "unspecified", dietaryTags: kit.dietaryTags ?? [], nutrition, allergenCodes: codes,
    allergenReviewedAt: unknown.length ? undefined : kit.allergenReviewedAt, storageInstructions: kit.storageInstructions, shelfLifeDays: kit.shelfLifeDays,
    revision: kit.recipeVersion ?? 1,
  });
  await recipe.save({ session });
  created.recipes.push({ record: recipe, label: slug });

  const offers = [];
  for (const offer of (kit.addOns ?? []).filter(({ enabled }) => enabled !== false)) offers.push({ addOn: await addOnFor(offer, kit, session, created) });
  const next = new MealKit({
    _id: kit._id, slug: kit.slug, name: kit.name, description: kit.description, categories: kit.category ? [kit.category] : [], recipe: recipe._id,
    photos: [...new Set([kit.image, ...kit.gallery ?? []].filter(Boolean))].slice(0, 8).map((url) => ({ url, alt: kit.name })),
    currency: kit.currency ?? "INR",
    configurations: kit.configurations.map(({ sku, label, servings, priceMinor, enabled }) => ({
      sku, label: label ?? servingLabel(servings), servings, priceMinor, enabled,
    })),
    addOns: offers, featured: kit.featured, sortOrder: kit.sortOrder ?? 0, status: kit.status,
    ...(kit.status === "published" && { publishedAt: kit.publishedAt ?? kit.createdAt }), ratingAverage: kit.ratingAverage ?? 0, ratingCount: kit.ratingCount ?? 0,
  });
  await next.validate();
  const references = await loadReferences([next], session, { withAddOns: true });
  const missing = next.status === "published" ? blockers(publicationChecklist(next, references)).map(({ label }) => label) : [];
  if (next.status === "published" && unknown.length) missing.push("Allergens");
  if (missing.length) {
    next.status = "draft";
    next.publishedAt = undefined;
    notes.push(`Kept as a draft: ${missing.join(", ")}.`);
  }
  next.facts = buildFacts(next, references);
  await backUp("mealkits", kit, session);
  const { _id, ...fields } = next.toObject({ versionKey: false });
  const result = await MealKit.collection.replaceOne({ _id: kit._id, ...(kit.__v === undefined ? {} : { __v: kit.__v }) }, {
    ...fields, createdAt: kit.createdAt ?? new Date(), updatedAt: kit.updatedAt ?? new Date(), __v: (kit.__v ?? 0) + 1,
  }, { session });
  if (!result.matchedCount) throw new Error("Someone edited this kit at the same moment. Run the command again.");
}

/** Runs the work and, for a preview, takes it back. Both paths therefore report the same thing. */
async function attempt(apply, work) {
  let result;
  try {
    await commerceTransaction(async (session) => {
      result = await work(session);
      if (!apply) throw new Undo();
    });
  } catch (error) {
    if (!(error instanceof Undo)) throw error;
  }
  return result;
}

/**
 * Moves an older catalogue to the current shape: recipes, shared add-ons, and named serving sizes.
 * Safe to repeat. Old records are copied to `legacycatalogrecords` before they change.
 */
export async function migrateCatalog({ apply = false } = {}) {
  const report = { converted: [], failed: [], notes: [], created: { ingredients: [], addOns: [], recipes: [] }, categories: 0, refreshed: 0, droppedIndexes: [] };
  const { db } = mongoose.connection;
  const names = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(({ name }) => name));

  if (apply) {
    for (const [collection, indexes] of Object.entries(oldIndexes)) {
      if (!names.has(collection)) continue;
      const present = new Set((await db.collection(collection).indexes()).map(({ name }) => name));
      for (const index of indexes.filter((name) => present.has(name))) {
        await db.collection(collection).dropIndex(index);
        report.droppedIndexes.push(index);
      }
    }
    await Promise.all([Category, Ingredient, AddOn, Recipe, MealKit].map((Model) => Model.createIndexes()));
  }

  const oldCategories = await Category.collection.find({ $or: [{ image: { $exists: true } }, { featured: { $exists: false } }, { __v: { $exists: false } }] }).toArray();
  report.categories = oldCategories.length;
  if (apply) {
    for (const category of oldCategories) {
      await backUp("categories", category);
      await Category.collection.updateOne({ _id: category._id }, {
        $set: { ...(category.image && !category.photo && { photo: { url: category.image, alt: category.name } }), featured: category.featured ?? false, __v: category.__v ?? 0 },
        $unset: { image: "", imagePublicId: "" },
      });
    }
    await AddOn.collection.updateMany({ minQuantity: { $exists: false } }, { $set: { minQuantity: 1 } });
  }

  // A preview takes every kit back, so each next kit first gets what the earlier ones would have
  // added. Otherwise a preview could not see that two kits contradict each other.
  const earlier = { ingredients: [], addOns: [], recipes: [] };
  const models = { ingredients: Ingredient, addOns: AddOn, recipes: Recipe };
  for await (const kit of MealKit.collection.find({ ingredients: { $exists: true } }).sort({ slug: 1 })) {
    const created = { ingredients: [], addOns: [], recipes: [] };
    let notes = [];
    try {
      await attempt(apply, async (session) => {
        for (const list of Object.values(created)) list.length = 0;
        notes = [];
        for (const [name, records] of Object.entries(earlier)) if (records.length) await models[name].collection.insertMany(records, { session });
        await convertKit(kit, session, created, notes);
      });
      report.converted.push(kit.slug);
      report.notes.push(...notes.map((message) => ({ slug: kit.slug, message })));
      for (const [name, list] of Object.entries(created)) {
        report.created[name].push(...list.map(({ label }) => label));
        if (!apply) earlier[name].push(...list.map(({ record }) => record.toObject()));
      }
    } catch (error) {
      report.failed.push({ slug: kit.slug, message: error.name === "ValidationError" ? `Invalid: ${Object.keys(error.errors).join(", ")}.` : error.message });
    }
  }

  // Brings the calculated fields of current records up to date, for example after a repair by hand.
  const ratings = new Map((await reviewStats()).map(({ _id, ...stats }) => [String(_id), stats]));
  for await (const kit of MealKit.find({ recipe: { $exists: true } }).cursor()) {
    await kit.validate();
    kit.set(ratings.get(kit.id) ?? { ratingCount: 0, ratingAverage: 0 });
    const facts = buildFacts(kit, await loadReferences([kit]));
    if (JSON.stringify(facts) !== JSON.stringify(kit.toObject().facts)) kit.facts = facts;
    const changed = kit.isModified();
    if (changed && apply) await kit.save({ timestamps: false });
    if (changed && !report.converted.includes(kit.slug)) report.refreshed += 1;
  }
  return report;
}
