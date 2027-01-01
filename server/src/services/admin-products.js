import { AddOn, Category, MealKit, Order, Recipe, User } from "../models/index.js";
import { openStatuses } from "../models/order-status.js";
import { AppError } from "../utils/app-error.js";
import {
  assign, changedFields, checkRecord, fieldError, loadRecord, nameFilter, pageMeta, photoData, saveChange,
} from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { variantStates } from "./availability.js";
import { buildFacts, loadReferences, recipeAllergens } from "./catalog-facts.js";
import { assetIds, discardUnused, resolvePhotos } from "./media.js";
import { blockers, publicationChecklist } from "./publication.js";

/* ---------- Reading ---------- */

function priceRange(configurations) {
  const prices = configurations.filter(({ enabled }) => enabled).map(({ priceMinor }) => priceMinor);
  return prices.length ? { minMinor: Math.min(...prices), maxMinor: Math.max(...prices) } : null;
}

const variantData = ({ sku, label, servings, priceMinor, compareAtMinor, enabled }, stock) => ({
  id: sku, label: label ?? `${servings} servings`, servings, priceMinor, ...(compareAtMinor && { compareAtMinor }), enabled, availability: stock.stateOf(sku),
});

function rowData(kit, categories, stock) {
  return {
    id: String(kit._id), slug: kit.slug, name: kit.name, image: kit.photos?.[0]?.url, status: kit.status,
    categories: (kit.categories ?? []).map((id) => categories.get(String(id))).filter(Boolean)
      .map(({ _id, slug, name, status }) => ({ id: String(_id), slug, name, active: status === "published" })),
    priceRange: priceRange(kit.configurations ?? []), variants: (kit.configurations ?? []).map((variant) => variantData(variant, stock)),
    featured: kit.featured, sortOrder: kit.sortOrder ?? 0, version: kit.__v ?? 0, updatedAt: kit.updatedAt, publishedAt: kit.publishedAt,
  };
}

export async function listProducts({ q, status, category, page, limit }) {
  const filter = { ...nameFilter(q), ...(status && { status }), ...(category && { categories: category }) };
  const [kits, total] = await Promise.all([
    MealKit.find(filter).select("slug name photos categories recipe configurations featured sortOrder status updatedAt publishedAt __v")
      .sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    MealKit.countDocuments(filter),
  ]);
  const categories = await Category.find({ _id: { $in: kits.flatMap((kit) => kit.categories ?? []) } }).select("slug name status").lean();
  const byId = new Map(categories.map((entry) => [String(entry._id), entry]));
  const stock = await variantStates(kits);
  return { data: kits.map((kit) => rowData(kit, byId, stock)), meta: pageMeta(page, limit, total) };
}

export async function getProduct(id) {
  const kit = (await loadRecord(MealKit, id)).toObject();
  const references = await loadReferences([kit], null, { withAddOns: true });
  const recipe = kit.recipe && references.recipes.get(String(kit.recipe));
  const people = await User.find({ _id: { $in: [kit.createdBy, kit.updatedBy].filter(Boolean) } }).select("name").lean();
  const person = (userId) => people.find(({ _id }) => String(_id) === String(userId))?.name ?? null;
  return {
    ...rowData(kit, references.categories, await variantStates([kit], references)),
    shortDescription: kit.shortDescription, description: kit.description, photos: (kit.photos ?? []).map(photoData),
    recipe: recipe ? {
      id: String(recipe._id), name: recipe.name, active: recipe.active, revision: recipe.revision, servings: recipe.servings,
      prepMinutes: recipe.prepMinutes, cookMinutes: recipe.cookMinutes, difficulty: recipe.difficulty, spiceLevel: recipe.spiceLevel,
      dietType: recipe.dietType, dietaryTags: recipe.dietaryTags, allergens: recipeAllergens(recipe, references.ingredients),
      nutrition: recipe.nutrition ?? {}, storageInstructions: recipe.storageInstructions, shelfLifeDays: recipe.shelfLifeDays,
      ingredientCount: recipe.ingredients.length, stepCount: recipe.steps.length,
    } : null,
    addOns: (kit.addOns ?? []).map(({ addOn, maxQuantity, variants }) => {
      const record = references.addOns.get(String(addOn));
      return {
        addOnId: String(addOn), name: record?.name ?? "Missing add-on", active: Boolean(record?.active), priceMinor: record?.priceMinor ?? 0,
        maxPerKit: record?.maxPerKit ?? 1, ...(maxQuantity && { maxQuantity }), variants: variants ?? [],
      };
    }),
    revision: kit.revision, checklist: publicationChecklist(kit, references), createdBy: person(kit.createdBy), updatedBy: person(kit.updatedBy), createdAt: kit.createdAt,
  };
}

/* ---------- Writing ---------- */

/** Refuses to drop a serving size that open orders still use. */
async function keepSoldVariants(kit, next, session) {
  const kept = new Set(next.map(({ sku }) => sku));
  const removed = (kit.configurations ?? []).filter(({ sku }) => !kept.has(sku));
  if (removed.length && await Order.exists({
    status: { $in: openStatuses },
    $or: [{ stockState: "reserved" }, { stockState: { $exists: false }, checkoutQuote: { $type: "objectId" } }],
    items: { $elemMatch: { mealKit: kit._id, configurationSku: { $in: removed.map(({ sku }) => sku) } } },
  }).session(session)) {
    throw new AppError(409, "CONFIGURATION_RESERVED", "Open orders still use this serving size. Switch it off now and remove it after they are delivered.");
  }
}

function nextVariants(kit, input) {
  const used = new Set([...(kit.configurations ?? []).map(({ sku }) => sku), ...input.map(({ id }) => id).filter(Boolean)]);
  return input.map(({ id, compareAtMinor, ...variant }) => {
    let sku = id;
    // A new serving size gets an ID that never changes afterwards, even when its name or servings do.
    if (!sku) {
      const stem = `KIT-${kit.slug.toUpperCase()}-${variant.servings}`;
      sku = stem;
      for (let copy = 2; used.has(sku); copy += 1) sku = `${stem}-V${copy}`;
      used.add(sku);
    }
    return { sku, ...variant, ...(compareAtMinor && { compareAtMinor }) };
  });
}

async function requireReferences(kit, { categoryIds, recipeId, addOns }, session) {
  if (categoryIds) {
    const found = await Category.find({ _id: { $in: categoryIds } }).select("status").session(session).lean();
    if (found.length !== new Set(categoryIds).size) throw fieldError("categoryIds", "Choose categories from the list.");
    const before = new Set((kit.categories ?? []).map(String));
    if (found.some(({ _id, status }) => status === "archived" && !before.has(String(_id)))) throw fieldError("categoryIds", "An archived category cannot be added.");
  }
  if (recipeId && String(kit.recipe) !== recipeId) {
    const recipe = await Recipe.findById(recipeId).select("active").session(session).lean();
    if (!recipe?.active) throw fieldError("recipeId", "Choose an active recipe.");
  }
  if (addOns) {
    const found = new Map((await AddOn.find({ _id: { $in: addOns.map(({ addOnId }) => addOnId) } }).select("active name maxPerKit").session(session).lean())
      .map((addOn) => [String(addOn._id), addOn]));
    const before = new Set((kit.addOns ?? []).map(({ addOn }) => String(addOn)));
    for (const [index, { addOnId, maxQuantity }] of addOns.entries()) {
      const addOn = found.get(addOnId);
      if (!addOn || (!addOn.active && !before.has(addOnId))) throw fieldError(`addOns.${index}`, "Choose an active add-on.");
      if (maxQuantity > addOn.maxPerKit) throw fieldError(`addOns.${index}`, `${addOn.name} allows at most ${addOn.maxPerKit} per kit.`);
    }
  }
}

/** Fills the search copy, runs every rule, and stops when a published product would no longer be complete. */
async function finish(kit, session, context, action, { isNew = false } = {}) {
  const references = await loadReferences([kit], session, { withAddOns: true });
  // The checklist comes first, because it names everything that is missing in words an admin can act on.
  if (kit.status === "published") {
    const missing = blockers(publicationChecklist(kit, references));
    if (missing.length) {
      throw new AppError(422, "PUBLICATION_BLOCKED", "This product is not complete enough to be published.", missing.map(({ key, message }) => ({ field: key, message })));
    }
  }
  await checkRecord(kit);
  const changes = changedFields(kit);
  if (!isNew && !changes.length) return false;
  if (!isNew && changes.some((field) => !["status", "publishedAt"].includes(field))) kit.revision += 1;
  kit.facts = buildFacts(kit, references);
  kit.updatedBy = context.actor;
  await kit.save({ session });
  await recordAudit(session, context, { resourceType: "PRODUCT", action, resource: kit._id, label: kit.name, fields: changes });
  return true;
}

export async function saveProduct(id, { version, categoryIds, recipeId, photos, variants, addOns, ...fields }, context) {
  let removed = [];
  const savedId = await saveChange(async (session) => {
    const kit = id ? await loadRecord(MealKit, id, version, session) : new MealKit({ createdBy: context.actor });
    if (kit.status === "archived") throw new AppError(409, "PRODUCT_ARCHIVED", "Restore this product as a draft before changing it.");
    await requireReferences(kit, { categoryIds, recipeId, addOns }, session);
    assign(kit, fields);
    if (categoryIds) kit.categories = categoryIds;
    if (recipeId !== undefined) kit.recipe = recipeId ?? undefined;
    const before = assetIds(kit.photos ?? []);
    if (photos) kit.photos = await resolvePhotos(photos, kit.photos ?? [], session, "photos");
    if (variants) {
      const next = nextVariants(kit, variants);
      await keepSoldVariants(kit, next, session);
      kit.configurations = next;
    }
    if (addOns) kit.addOns = addOns.map(({ addOnId, maxQuantity, variants: only }) => ({ addOn: addOnId, ...(maxQuantity && { maxQuantity }), variants: only }));
    await finish(kit, session, context, id ? "UPDATED" : "CREATED", { isNew: !id });
    const after = new Set(assetIds(kit.photos));
    removed = before.filter((asset) => !after.has(asset));
    return kit._id;
  });
  await discardUnused(removed, context);
  return getProduct(savedId);
}

/** The only way to change the status. Archived products can only go back to draft. */
export async function changeStatus(id, version, status, context) {
  const action = { published: "PUBLISHED", draft: "UNPUBLISHED", archived: "ARCHIVED" }[status];
  await saveChange(async (session) => {
    const kit = await loadRecord(MealKit, id, version, session);
    if (kit.status === "archived" && status === "published") throw new AppError(409, "PRODUCT_ARCHIVED", "Restore this product as a draft before publishing it.");
    kit.status = status;
    if (status === "published") kit.publishedAt ??= new Date();
    await finish(kit, session, context, action);
  });
  return getProduct(id);
}
