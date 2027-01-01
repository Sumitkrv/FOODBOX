import { commerceTransaction } from "../config/commerce-transaction.js";
import { AddOn, Category, Ingredient, MealKit, Recipe, StockBatch, Supplier } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dietaryConflicts } from "../utils/catalog-fields.js";
import { fromMilli, stockMilli, toBaseQuantity, units } from "../utils/units.js";
import { recordAudit } from "./audit.js";
import { refreshFacts } from "./catalog-facts.js";
import { assetIds, discardUnused, resolvePhotos } from "./media.js";
import { stockChanged } from "./stock-changes.js";
import { forgetStockView } from "./stock-view.js";

/* ---------- Shared by every catalogue record ---------- */

export const fieldError = (field, message) => new AppError(422, "VALIDATION_ERROR", message, [{ field: `body.${field}`, message }]);
export const inUse = (message, details) => new AppError(409, "RECORD_IN_USE", message, details);
export const escapePattern = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds a record by part of its name or address name. The text is escaped, so it is never a pattern. */
export function nameFilter(q) {
  if (!q) return {};
  const pattern = { $regex: escapePattern(q), $options: "i" };
  return { $or: [{ name: pattern }, { slug: pattern }] };
}

export function pageMeta(page, limit, total) {
  const totalPages = Math.ceil(total / limit);
  return { page, limit, total, totalPages, hasNext: page < totalPages, hasPrevious: page > 1 && totalPages > 0 };
}

export async function loadRecord(Model, id, version, session) {
  const record = await Model.findById(id).session(session ?? null);
  if (!record) throw new AppError(404, "NOT_FOUND", "The catalogue record was not found.");
  if (version !== undefined && (record.__v ?? 0) !== version) {
    throw new AppError(409, "CATALOGUE_CHANGED", "Someone else changed this record. Reload it before saving.");
  }
  return record;
}

// Requests use the public names of a few stored fields.
const requestNames = { configurations: "variants", categories: "categoryIds", recipe: "recipeId" };
const requestField = (path) => path.replace(/^[^.]+/, (name) => requestNames[name] ?? name);

/** Runs the model's own rules and names each field that failed, without repeating what was sent. */
export async function checkRecord(record) {
  try {
    await record.validate();
  } catch (error) {
    if (error.name !== "ValidationError") throw error;
    throw new AppError(422, "VALIDATION_ERROR", "Check the marked fields.", Object.entries(error.errors).map(([path, { kind, message }]) => ({
      field: `body.${requestField(path)}`, message: kind === "user defined" ? message : "Check this value.",
    })));
  }
}

/** Runs one change in a transaction and turns a taken name into a field error. */
export async function saveChange(work) {
  try {
    const result = await commerceTransaction(work);
    // A new recipe, serving size, or status can change what can be ordered.
    forgetStockView();
    return result;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const field = error.keyPattern?.slug ? "slug" : error.keyPattern?.["configurations.sku"] ? "variants" : null;
    if (!field) throw error;
    const message = field === "slug" ? "Another record already uses this address name." : "Another product already uses one of these variant IDs.";
    throw new AppError(409, "CONFLICT", message, [{ field: `body.${field}`, message }], error);
  }
}

export function assign(record, fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) record.set(name, value === null ? undefined : value);
  }
}

/** Changed top-level fields, without the ones the database keeps for itself. */
export const changedFields = (record) => record.directModifiedPaths().map((path) => path.split(".")[0])
  .filter((path, index, all) => all.indexOf(path) === index && !["facts", "updatedBy", "revision", "available", "catalogPriceMinor", "createdBy"].includes(path));

export const photoData = (photo) => photo?.url
  ? { ...(photo.asset && { assetId: String(photo.asset) }), url: photo.url, ...(photo.alt && { alt: photo.alt }) } : undefined;
const base = (record) => ({
  id: String(record._id), slug: record.slug, name: record.name, version: record.__v ?? 0, createdAt: record.createdAt, updatedAt: record.updatedAt,
});
const reference = ({ _id, name, status, active }, type) => ({ type, id: String(_id), name, active: active ?? status === "published" });

/* ---------- Stock warnings of an ingredient ---------- */

const watched = { lowStock: "lowStockMilli", reorder: "reorderMilli" };

/** Thresholds arrive in the base unit, such as 1500 for 1.5 kg, and are stored like every stock quantity. */
function setThresholds(record, input) {
  for (const [field, path] of Object.entries(watched)) {
    if (input[field] === undefined) continue;
    try {
      record.set(path, input[field] === null ? undefined : stockMilli(input[field], record.baseUnit, { allowZero: true }));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw fieldError(field, error.message);
    }
  }
}

/* ---------- Ingredient lines ---------- */

async function resolveLines(input, current, session, field = "ingredients") {
  const ingredients = new Map((await Ingredient.find({ _id: { $in: input.map(({ ingredientId }) => ingredientId) } }).session(session).lean())
    .map((ingredient) => [String(ingredient._id), ingredient]));
  const already = new Set(current.map(({ ingredient }) => String(ingredient)));
  const lines = input.map(({ ingredientId, amount, unit, ...rest }, index) => {
    const ingredient = ingredients.get(ingredientId);
    if (!ingredient) throw fieldError(`${field}.${index}`, "Choose an ingredient from the list.");
    if (!ingredient.active && !already.has(ingredientId)) throw fieldError(`${field}.${index}`, `${ingredient.name} is inactive. Activate it before using it in a recipe.`);
    if (units[unit].base !== ingredient.baseUnit) {
      throw fieldError(`${field}.${index}`, `${ingredient.name} is measured in ${ingredient.baseUnit}. ${unit} cannot be converted to that.`);
    }
    return { ingredient: ingredient._id, ...toBaseQuantity(amount, unit), ...rest };
  });
  return { lines, ingredients };
}

const lineData = (names) => ({ ingredient, amount, unit, note, scaling }) => ({
  ingredientId: String(ingredient), name: names.get(String(ingredient)) ?? "Missing ingredient", amount, unit,
  ...(note && { note }), ...(scaling && { scaling }),
});

async function ingredientNames(records) {
  const ids = records.flatMap(({ ingredients }) => ingredients.map(({ ingredient }) => ingredient));
  return new Map((await Ingredient.find({ _id: { $in: ids } }).select("name").lean()).map(({ _id, name }) => [String(_id), name]));
}

/* ---------- What makes each kind of record different ---------- */

const productsWith = (filter, session) => MealKit.find(filter).select("name status").sort({ name: 1 }).limit(50).session(session ?? null).lean();
const publishedWith = (filter, session) => productsWith({ ...filter, status: "published" }, session);
const named = (records, field) => records.map(({ name }) => ({ field, message: name }));

/** Published products that would have no active category left without this one. */
async function onlyCategoryOf(id, session) {
  const products = await MealKit.find({ status: "published", categories: id }).select("name categories").session(session).lean();
  const others = await Category.find({ _id: { $in: products.flatMap(({ categories }) => categories), $ne: id }, status: "published" })
    .select("_id").session(session).lean();
  const active = new Set(others.map(({ _id }) => String(_id)));
  return products.filter(({ categories }) => !categories.some((category) => active.has(String(category))));
}

async function countProducts(field, ids) {
  const rows = await MealKit.aggregate([
    { $match: { [field]: { $in: ids } } }, { $unwind: `$${field.split(".")[0]}` }, { $match: { [field]: { $in: ids } } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map(({ _id, count }) => [String(_id), count]));
}

const kinds = {
  categories: {
    Model: Category, resourceType: "CATEGORY", sort: { sortOrder: 1, slug: 1 },
    stateFields: (state) => ({ status: { active: "published", inactive: "draft", archived: "archived" }[state] }),
    isActive: (record) => record.status === "published",
    counts: (ids) => countProducts("categories", ids),
    async prepare(record, input, session) {
      if (!record.isNew || input.sortOrder !== undefined) return;
      // A new category goes to the end. The admin page can move it.
      const last = await Category.findOne().sort({ sortOrder: -1 }).select("sortOrder").session(session).lean();
      record.sortOrder = last ? Math.min(last.sortOrder + 10, 10_000) : 0;
    },
    usedBy: async (id) => (await productsWith({ categories: id })).map((record) => reference(record, "product")),
    async deactivate(record, session) {
      const blocked = await onlyCategoryOf(record._id, session);
      if (blocked.length) throw inUse("Published products have no other active category. Move or unpublish them first.", named(blocked, "product"));
    },
    affected: (record) => ({ categories: record._id }),
    view: ({ description, icon, photo, sortOrder, featured, status }) => ({
      description, icon, photo: photoData(photo), sortOrder, featured, state: { published: "active", draft: "inactive", archived: "archived" }[status],
    }),
  },
  ingredients: {
    Model: Ingredient, resourceType: "INGREDIENT", sort: { name: 1, slug: 1 },
    counts: async (ids) => new Map((await Recipe.aggregate([
      { $match: { "ingredients.ingredient": { $in: ids } } }, { $unwind: "$ingredients" }, { $match: { "ingredients.ingredient": { $in: ids } } },
      { $group: { _id: "$ingredients.ingredient", count: { $sum: 1 } } },
    ])).map(({ _id, count }) => [String(_id), count])),
    async usedBy(id) {
      const [recipes, addOns] = await Promise.all([Recipe, AddOn].map((Model) => Model.find({ "ingredients.ingredient": id }).select("name active").sort({ name: 1 }).limit(50).lean()));
      const products = await productsWith({ recipe: { $in: recipes.map(({ _id }) => _id) } });
      return [
        ...recipes.map((record) => reference(record, "recipe")), ...addOns.map((record) => reference(record, "add-on")),
        ...products.map((record) => reference(record, "product")),
      ];
    },
    async prepare(record, _input, session) {
      setThresholds(record, _input);
      if (record.isNew) return;
      if (record.isModified("baseUnit") && await StockBatch.exists({ ingredient: record._id }).session(session)) {
        throw inUse("Stock of this ingredient was already received in its current unit.");
      }
      const recipes = await Recipe.find({ "ingredients.ingredient": record._id }).select("name allergenCodes dietType dietaryTags").session(session).lean();
      if (record.isModified("baseUnit") && (recipes.length || await AddOn.exists({ "ingredients.ingredient": record._id }).session(session))) {
        throw inUse("Recipes or add-ons already measure this ingredient in its current unit.", named(recipes, "recipe"));
      }
      if (record.isModified("allergenCodes")) {
        const wrong = recipes.filter(({ allergenCodes, ...recipe }) => dietaryConflicts({ ...recipe, allergens: [...allergenCodes, ...record.allergenCodes] }).length);
        if (wrong.length) throw inUse("These recipes make a dietary claim that this allergen contradicts. Correct them first.", named(wrong, "recipe"));
      }
    },
    async deactivate(record, session) {
      const recipes = await Recipe.find({ "ingredients.ingredient": record._id }).select("_id").session(session).lean();
      const products = await publishedWith({ recipe: { $in: recipes.map(({ _id }) => _id) } }, session);
      if (products.length) throw inUse("Published products use this ingredient. Change their recipes or unpublish them first.", named(products, "product"));
      if (await StockBatch.exists({ ingredient: record._id, onHandMilli: { $gt: 0 } }).session(session)) {
        throw inUse("Stock of this ingredient is still on hand. Record what happened to it first.");
      }
    },
    changed: (id) => stockChanged([id]),
    async affected(record, session) {
      const recipes = await Recipe.find({ "ingredients.ingredient": record._id }).select("_id").session(session).lean();
      return { recipe: { $in: recipes.map(({ _id }) => _id) } };
    },
    view: ({ description, baseUnit, displayUnit, photo, allergenCodes, allergenReviewedAt, storageInstructions, handlingRequirements, sourceNote, expiryPolicy, lowStockMilli, reorderMilli, expiryWarningDays, active }) => ({
      description, baseUnit, displayUnit, photo: photoData(photo), allergenCodes, allergensReviewed: Boolean(allergenReviewedAt), storageInstructions, handlingRequirements, sourceNote,
      expiryPolicy: expiryPolicy ?? "tracked", expiryWarningDays, ...(Number.isInteger(lowStockMilli) && { lowStock: fromMilli(lowStockMilli) }), ...(Number.isInteger(reorderMilli) && { reorder: fromMilli(reorderMilli) }),
      state: active ? "active" : "archived",
    }),
  },
  recipes: {
    Model: Recipe, resourceType: "RECIPE", sort: { name: 1, slug: 1 },
    counts: (ids) => countProducts("recipe", ids),
    usedBy: async (id) => (await productsWith({ recipe: id })).map((record) => reference(record, "product")),
    photos: (record) => record.steps?.map(({ photo }) => photo) ?? [],
    async prepare(record, input, session) {
      if (input.steps) {
        const withPhoto = input.steps.filter(({ photo }) => photo);
        const photos = await resolvePhotos(withPhoto.map(({ photo }) => photo), this.photos(record).filter(Boolean), session, "steps");
        record.steps = input.steps.map(({ photo, ...step }) => ({ ...step, ...(photo && { photo: photos.shift() }) }));
      }
      if (input.ingredients) {
        const { lines } = await resolveLines(input.ingredients, record.ingredients ?? [], session);
        record.ingredients = lines;
      }
      const ids = record.ingredients.map(({ ingredient }) => ingredient);
      const listed = await Ingredient.find({ _id: { $in: ids } }).select("allergenCodes").session(session).lean();
      const [conflict] = dietaryConflicts({
        dietType: record.dietType, dietaryTags: record.dietaryTags, allergens: [...new Set([...record.allergenCodes, ...listed.flatMap(({ allergenCodes }) => allergenCodes)])],
      });
      if (conflict) throw fieldError("dietaryTags", conflict);
      // A changed ingredient list needs a new look at the allergens.
      if (!record.isNew && record.isModified("ingredients") && input.allergensReviewed === undefined) record.allergenReviewedAt = undefined;
      if (!record.isNew && changedFields(record).some((field) => field !== "active")) record.revision += 1;
    },
    async deactivate(record, session) {
      const products = await publishedWith({ recipe: record._id }, session);
      if (products.length) throw inUse("Published products use this recipe. Unpublish them or choose another recipe first.", named(products, "product"));
    },
    affected: (record) => ({ recipe: record._id }),
    async names(records) { return ingredientNames(records); },
    view: (recipe, names) => ({
      description: recipe.description, servings: recipe.servings, ingredients: recipe.ingredients.map(lineData(names)),
      steps: recipe.steps.map(({ text, photo, minutes, note }) => ({ text, photo: photoData(photo), minutes, note })),
      equipment: recipe.equipment, prepMinutes: recipe.prepMinutes, cookMinutes: recipe.cookMinutes, difficulty: recipe.difficulty, cuisine: recipe.cuisine,
      spiceLevel: recipe.spiceLevel, dietType: recipe.dietType, dietaryTags: recipe.dietaryTags, nutrition: recipe.nutrition ?? {},
      allergenCodes: recipe.allergenCodes, allergensReviewed: Boolean(recipe.allergenReviewedAt), crossContactNote: recipe.crossContactNote,
      storageInstructions: recipe.storageInstructions, shelfLifeDays: recipe.shelfLifeDays, revision: recipe.revision,
      state: recipe.active ? "active" : "archived",
    }),
  },
  "add-ons": {
    Model: AddOn, resourceType: "ADD_ON", sort: { name: 1, slug: 1 },
    counts: (ids) => countProducts("addOns.addOn", ids),
    usedBy: async (id) => (await productsWith({ "addOns.addOn": id })).map((record) => reference(record, "product")),
    async prepare(record, input, session) {
      if (input.ingredients) record.ingredients = (await resolveLines(input.ingredients, record.ingredients ?? [], session)).lines;
    },
    async names(records) { return ingredientNames(records); },
    view: ({ description, photo, priceMinor, minQuantity, maxPerKit, ingredients, nutrition, allergenCodes, allergenReviewedAt, active }, names) => ({
      description, photo: photoData(photo), priceMinor, minQuantity, maxPerKit, ingredients: ingredients.map(lineData(names)), nutrition: nutrition ?? {},
      allergenCodes, allergensReviewed: Boolean(allergenReviewedAt), state: active ? "active" : "archived",
    }),
  },
  suppliers: {
    Model: Supplier, resourceType: "SUPPLIER", sort: { name: 1, slug: 1 }, photos: () => [],
    // How many deliveries came from each supplier.
    counts: async (ids) => new Map((await StockBatch.aggregate([{ $match: { supplier: { $in: ids } } }, { $group: { _id: "$supplier", count: { $sum: 1 } } }])).map(({ _id, count }) => [String(_id), count])),
    usedBy: async () => [],
    async prepare(record, input, session) {
      if (!input.ingredientIds) return;
      const found = await Ingredient.countDocuments({ _id: { $in: input.ingredientIds } }).session(session);
      if (found !== input.ingredientIds.length) throw fieldError("ingredientIds", "Choose ingredients from the list.");
      record.ingredients = input.ingredientIds;
    },
    async names(records) {
      return new Map((await Ingredient.find({ _id: { $in: records.flatMap(({ ingredients = [] }) => ingredients) } }).select("name").lean()).map(({ _id, name }) => [String(_id), name]));
    },
    view: ({ contactName, email, phone, address, ingredients = [], registrationReference, notes, active }, names) => ({
      contactName, email, phone, address, registrationReference, notes, state: active ? "active" : "archived",
      ingredients: ingredients.map((id) => ({ id: String(id), name: names.get(String(id)) ?? "Missing ingredient" })),
    }),
  },
};
export const recordKinds = Object.keys(kinds);
const stateFields = (kind, state) => !state ? {} : kind.stateFields?.(state) ?? { active: state === "active" };
const isActive = (kind, record) => kind.isActive ? kind.isActive(record) : record.active;

async function present(kind, records) {
  const names = kind.names && await kind.names(records);
  return records.map((record) => ({ ...base(record), ...kind.view(record, names) }));
}

/* ---------- Operations ---------- */

export async function listRecords(name, { q, state, page, limit }) {
  const kind = kinds[name];
  const filter = { ...nameFilter(q), ...stateFields(kind, state) };
  const [records, total] = await Promise.all([
    kind.Model.find(filter).sort(kind.sort).skip((page - 1) * limit).limit(limit).lean(), kind.Model.countDocuments(filter),
  ]);
  const [counts, rows] = await Promise.all([kind.counts(records.map(({ _id }) => _id)), present(kind, records)]);
  return { data: rows.map((row) => ({ ...row, usedByCount: counts.get(row.id) ?? 0 })), meta: pageMeta(page, limit, total) };
}

export async function getRecord(name, id) {
  const kind = kinds[name];
  const record = (await loadRecord(kind.Model, id)).toObject();
  const [[data], usedBy, counts] = await Promise.all([present(kind, [record]), kind.usedBy(record._id), name === "suppliers" ? kind.counts([record._id]) : null]);
  return { ...data, usedByCount: counts ? counts.get(data.id) ?? 0 : usedBy.length, usedBy };
}

/** Creates or changes one record, its audit event, and the search copy of every product it affects. */
export async function saveRecord(name, id, { version, ...input }, context, action) {
  const kind = kinds[name];
  let removed = [];
  const savedId = await saveChange(async (session) => {
    const record = id ? await loadRecord(kind.Model, id, version, session) : new kind.Model();
    const wasActive = !record.isNew && isActive(kind, record);
    const photosOf = () => (kind.photos ? kind.photos(record) : [record.photo]).filter(Boolean);
    const before = assetIds(photosOf());
    const { ingredients: _lines, steps: _steps, ingredientIds: _supplied, lowStock: _low, reorder: _reorder, photo, allergensReviewed, state, ...fields } = input;
    assign(record, { ...fields, ...stateFields(kind, state) });
    if (photo !== undefined) {
      const [resolved] = photo ? await resolvePhotos([photo], photosOf(), session, "photo") : [];
      record.photo = resolved;
    }
    if (allergensReviewed === false) record.allergenReviewedAt = undefined;
    if (allergensReviewed === true && !(record.allergenReviewedAt && !["allergenCodes", "ingredients"].some((path) => record.isModified(path)))) {
      record.allergenReviewedAt = new Date();
    }
    await kind.prepare?.(record, input, session);
    await checkRecord(record);
    if (wasActive && !isActive(kind, record)) await kind.deactivate?.(record, session);
    const changes = changedFields(record);
    if (!record.isNew && !changes.length) return record._id;
    const isNew = record.isNew;
    await record.save({ session });
    if (!isNew && kind.affected) await refreshFacts(await kind.affected(record, session), session);
    await recordAudit(session, context, {
      resourceType: kind.resourceType, action: action ?? (isNew ? "CREATED" : "UPDATED"), resource: record._id, label: record.name, fields: changes,
    });
    const after = new Set(assetIds(photosOf()));
    removed = before.filter((asset) => !after.has(asset));
    return record._id;
  });
  await discardUnused(removed, context);
  await kind.changed?.(savedId);
  return getRecord(name, savedId);
}

/** Nothing is ever deleted: carts, orders, and other records may still point to it. */
export function archiveRecord(name, id, version, context) {
  return saveRecord(name, id, { version, state: "archived" }, context, "ARCHIVED");
}

export async function reorderCategories(items, context) {
  if (new Set(items.map(({ id }) => id)).size !== items.length) throw fieldError("items", "List each category once.");
  await saveChange(async (session) => {
    for (const [index, { id, version }] of items.entries()) {
      const record = await loadRecord(Category, id, version, session);
      record.sortOrder = index * 10;
      if (!record.isModified("sortOrder")) continue;
      await record.save({ session });
      await recordAudit(session, context, { resourceType: "CATEGORY", action: "UPDATED", resource: record._id, label: record.name, fields: ["sortOrder"] });
    }
  });
  return listRecords("categories", { page: 1, limit: 100 });
}
