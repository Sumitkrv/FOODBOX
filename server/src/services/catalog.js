import { createHash } from "node:crypto";
import { Category, MealKit, Review, SubscriptionPlan } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { pageMeta, loadRecord } from "./admin-records.js";
import { assessSelection, requirePublished, variantStates } from "./availability.js";
import { loadReferences, recipeAllergens } from "./catalog-facts.js";
import { listCollections, relatedProducts, searchProducts, suggest } from "./catalog-search.js";
import { nutritionPerKit, nutritionPerServing, nutritionWithExtras, scaleIngredients } from "./portions.js";
import { multiplyMinor, offerLimits, priceSelection, sumMinor } from "./pricing.js";
import { stockView } from "./stock-view.js";

/* ---------- Shapes ---------- */

const image = (photo) => photo?.url ? { image: photo.url, imageAlt: photo.alt ?? "" } : {};
const excerpt = (value = "") => value.length <= 160 ? value : `${value.slice(0, 157).replace(/\s+\S*$/, "")}…`;
const variantData = ({ sku, label, servings, priceMinor, compareAtMinor }, availability) => ({
  id: sku, label, servings, priceMinor, ...(compareAtMinor && { compareAtMinor }), available: availability === "AVAILABLE", availability,
});
/** One answer for several serving sizes: one that can be ordered is enough, and not knowing is not "sold out". */
const together = (states) => ["AVAILABLE", "UNKNOWN"].find((state) => states.includes(state)) ?? "UNAVAILABLE";

/** What a card shows. `offer` is the serving size whose price is displayed, and `matching` lists those that fit the filters. */
function summary(kit, categoryNames, stock) {
  const { facts = {} } = kit;
  const variants = kit.configurations.filter(({ enabled }) => enabled);
  const matching = variants.filter(({ sku }) => !kit.eligible || kit.eligible.includes(sku));
  const byPrice = [...matching].sort((a, b) => a.priceMinor - b.priceMinor || a.servings - b.servings || (a.sku < b.sku ? -1 : 1));
  const offer = kit.offer ?? byPrice.find(({ sku }) => stock.stateOf(sku) === "AVAILABLE") ?? byPrice[0];
  const data = (variant) => variantData(variant, stock.stateOf(variant.sku));
  const availability = together(matching.map(({ sku }) => stock.stateOf(sku)));
  const categories = (facts.categories ?? []).filter((slug) => categoryNames.has(slug)).map((slug) => ({ slug, name: categoryNames.get(slug) }));
  return {
    id: String(kit._id), slug: kit.slug, name: kit.name, shortDescription: kit.shortDescription || excerpt(kit.description),
    ...image(kit.photos?.[0]), category: categories[0]?.slug, categoryName: categories[0]?.name, categories,
    cookTimeMinutes: facts.minutes, spiceLevel: facts.spice, ...(facts.difficulty && { difficulty: facts.difficulty }),
    dietType: facts.diet ?? "unspecified", dietaryTags: facts.tags ?? [], featured: kit.featured, currency: kit.currency,
    offer: offer ? data(offer) : null,
    priceRange: byPrice.length ? { minMinor: byPrice[0].priceMinor, maxMinor: byPrice.at(-1).priceMinor } : null,
    available: availability === "AVAILABLE", availability,
    rating: { average: kit.ratingCount ? kit.ratingAverage : null, count: kit.ratingCount ?? 0 },
    variants: variants.map(data), matching: matching.map(({ sku }) => sku),
  };
}

/** Changes when anything a customer chose or was quoted could be different. */
function publicRevision(kit, recipe, offers) {
  const state = [
    kit.configurations.filter(({ enabled }) => enabled).map(({ sku, label, servings, priceMinor }) => [sku, label, servings, priceMinor]),
    offers.map(({ id, name, priceMinor, minQuantity, maxQuantity, variants }) => [id, name, priceMinor, minQuantity, maxQuantity, variants]),
    String(recipe?._id), recipe?.revision,
  ];
  return createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 16);
}

/** The revision a product page shows, for a kit whose references are loaded. */
export const productRevision = (kit, references) => publicRevision(kit, references.recipes.get(String(kit.recipe)), addOnOffers(kit, references.addOns));

/** Add-ons a customer can choose, with the serving sizes they fit. */
function addOnOffers(kit, addOns) {
  const variants = kit.configurations.filter(({ enabled }) => enabled);
  return kit.addOns.flatMap((offer) => {
    const addOn = addOns.get(String(offer.addOn));
    const fitting = variants.filter(({ sku }) => offerLimits(offer, addOn, sku));
    if (!fitting.length) return [];
    const { min, max } = offerLimits(offer, addOn, fitting[0].sku);
    return [{
      id: addOn.slug, name: addOn.name, ...(addOn.description && { description: addOn.description }), ...image(addOn.photo),
      priceMinor: addOn.priceMinor, minQuantity: min, maxQuantity: max,
      variants: fitting.map(({ sku }) => sku), nutrition: nutritionPerServing(addOn),
      allergens: { codes: addOn.allergenCodes ?? [], reviewed: Boolean(addOn.allergenReviewedAt) },
    }];
  });
}

/** Cards for a list of products that is chosen elsewhere, such as a weekly menu. */
export async function productCards(kits) {
  if (!kits.length) return new Map();
  const [references, stock, names] = [await loadReferences(kits, null, { withAddOns: true }), await stockView(), await publishedNames()];
  return new Map(kits.map((kit) => {
    const recipe = kit.recipe && references.recipes.get(String(kit.recipe));
    return [String(kit._id), {
      ...summary(kit, names, stock), ...(recipe?.cuisine && { cuisine: recipe.cuisine }),
      ...(recipe?.prepMinutes !== undefined && { prepMinutes: recipe.prepMinutes }),
      nutritionPerServing: recipe ? nutritionPerServing(recipe) : null,
      allergens: { ...recipeAllergens(recipe, references.ingredients), ...(recipe?.crossContactNote && { crossContactNote: recipe.crossContactNote }) },
      addOns: addOnOffers(kit, references.addOns),
    }];
  }));
}

function detail(kit, references, stock) {
  const recipe = kit.recipe && references.recipes.get(String(kit.recipe));
  const names = new Map([...references.ingredients].map(([id, { name }]) => [id, name]));
  const categoryNames = new Map([...references.categories.values()].filter(({ status }) => status === "published").map(({ slug, name }) => [slug, name]));
  const addOns = addOnOffers(kit, references.addOns);
  const base = summary(kit, categoryNames, stock);
  return {
    ...base, description: kit.description ?? "", photos: (kit.photos ?? []).map(({ url, alt }) => ({ url, alt: alt ?? "" })),
    variants: base.variants.map((variant) => ({
      ...variant, ingredients: recipe ? scaleIngredients(recipe, variant.servings, names) : [], nutrition: recipe ? nutritionPerKit(recipe, variant.servings) : null,
    })),
    recipe: recipe ? {
      name: recipe.name, ...(recipe.description && { description: recipe.description }), servings: recipe.servings, revision: recipe.revision,
      ...(recipe.prepMinutes !== undefined && { prepMinutes: recipe.prepMinutes }), cookMinutes: recipe.cookMinutes, equipment: recipe.equipment ?? [],
      steps: recipe.steps.map(({ text, minutes, note, photo }) => ({ text, ...(minutes && { minutes }), ...(note && { note }), ...image(photo) })),
    } : null,
    nutritionPerServing: nutritionPerServing(recipe),
    allergens: { ...recipeAllergens(recipe, references.ingredients), ...(recipe?.crossContactNote && { crossContactNote: recipe.crossContactNote }) },
    ...(recipe?.storageInstructions && { storageInstructions: recipe.storageInstructions }), ...(recipe?.shelfLifeDays && { shelfLifeDays: recipe.shelfLifeDays }),
    addOns, revision: publicRevision(kit, recipe, addOns),
  };
}

/* ---------- Products ---------- */

const publishedNames = async () => new Map((await Category.find({ status: "published" }).select("slug name").lean()).map(({ slug, name }) => [slug, name]));

async function listCategories() {
  const categories = await Category.find({ status: "published" }).sort({ sortOrder: 1, slug: 1 }).lean();
  return categories.map(({ slug, name, description, icon, photo, featured }) => ({
    slug, name, ...(description && { description }), ...(icon && { icon }), ...image(photo), featured: Boolean(featured),
  }));
}

async function listProducts(query) {
  const { page, limit, q, sort: requested, ...filters } = query;
  const stock = await stockView();
  const [{ rows, total, facets, search, sort }, names] = await Promise.all([searchProducts(query, stock.available), publishedNames()]);
  return {
    data: rows.map((kit) => summary(kit, names, stock)),
    meta: {
      ...pageMeta(page, limit, total), sort, filters: { ...(q && { q }), ...(requested && { sort: requested }), ...filters },
      corrections: Object.entries(search.corrections).map(([from, to]) => ({ from, to })), facets,
    },
  };
}

async function getProduct(slug) {
  const kit = await requirePublished(slug);
  const references = await loadReferences([kit], null, { withAddOns: true });
  return detail(kit, references, await variantStates([kit], references));
}

/** The page a customer would see, also for a draft. Admin only. */
async function previewProduct(id) {
  const kit = (await loadRecord(MealKit, id)).toObject();
  const references = await loadReferences([kit], null, { withAddOns: true });
  const page = detail({ ...kit, configurations: kit.configurations ?? [], addOns: kit.addOns ?? [] }, references, await variantStates([kit], references));
  return { ...page, status: kit.status };
}

async function suggestions({ q }) {
  const { products, categories } = await suggest(q);
  return { products: products.map(({ slug, name, photo }) => ({ slug, name, ...image(photo) })), categories };
}

async function related(slug, { limit }) {
  const [kit, stock] = await Promise.all([requirePublished(slug), stockView()]);
  const [rows, names] = await Promise.all([relatedProducts(kit, limit, stock.available), publishedNames()]);
  return rows.map((row) => {
    const category = row.shared.map((name) => names.get(name)).find(Boolean);
    return { ...summary(row, names, stock), reason: category ? `Also in ${category}` : row.score > 0 ? "Similar to this meal" : "More from our menu" };
  });
}

/* ---------- Quote ---------- */

/** Loads and checks what a customer chose. Nothing but the choice itself comes from the browser. */
async function readSelection(slug, { variantId, quantity, addOns: extras, productRevision: seenRevision }) {
  const kit = await requirePublished(slug);
  const references = await loadReferences([kit], null, { withAddOns: true });
  const recipe = references.recipes.get(String(kit.recipe));
  const revision = productRevision(kit, references);
  if (seenRevision !== undefined && seenRevision !== revision) {
    throw new AppError(409, "PRODUCT_CHANGED", "This meal kit changed while you were choosing. Review the new details.");
  }
  const priced = priceSelection(kit, [...references.addOns.values()], {
    sku: variantId, quantity, extras: extras.map(({ addOnId, quantity: count }) => ({ code: addOnId, quantity: count })),
  });
  if (priced.problems.length) {
    throw new AppError(422, "INVALID_SELECTION", "This selection is not possible.", priced.problems.map(({ code, addOnId, message }) => ({
      field: code === "VARIANT_UNAVAILABLE" ? "body.variantId" : addOnId ? `body.addOns.${addOnId}` : "body.quantity", message,
    })));
  }
  return { kit, references, recipe, revision, priced, variant: priced.variant };
}

/** Whether a selection can be made right now. It reserves nothing and says nothing about the quantities in stock. */
async function availability(slug, input) {
  const { kit, references, recipe, revision, priced, variant } = await readSelection(slug, input);
  const { state, checkedAt, reason, message } = await assessSelection({ recipe, servings: variant.servings, addOns: priced.addOns, quantity: input.quantity, ingredients: references.ingredients });
  return { product: { slug: kit.slug, revision }, variantId: variant.sku, quantity: input.quantity, state, ...(reason && { reason, message }), checkedAt };
}

/**
 * Prices a selection from stored records and changes nothing. The result is the price right now:
 * the cart and checkout calculate it again.
 */
async function quote(slug, input) {
  const { quantity } = input;
  const { kit, references, recipe, revision, priced, variant } = await readSelection(slug, input);
  const names = new Map([...references.ingredients].map(([id, { name }]) => [id, name]));
  const allergens = recipeAllergens(recipe, references.ingredients);
  const { total, incomplete } = nutritionWithExtras(recipe, variant.servings, priced.addOns.map(({ addOn, quantity: count }) => ({ nutrition: addOn.nutrition, quantity: count })));
  const { limit, variant: variantStock, ...stock } = await assessSelection({ recipe, servings: variant.servings, addOns: priced.addOns, quantity, ingredients: references.ingredients });
  const warnings = [];
  if (!allergens.reviewed) warnings.push({ code: "ALLERGENS_UNCONFIRMED", message: "The allergen list of this meal has not been confirmed." });
  if (priced.addOns.some(({ addOn }) => !addOn.allergenReviewedAt)) warnings.push({ code: "ADD_ON_ALLERGENS_UNCONFIRMED", message: "Allergens of the chosen extras have not been confirmed." });
  if (incomplete.length) warnings.push({ code: "NUTRITION_INCOMPLETE", message: "Nutrition for some extras is not known, so those totals are left out." });
  return {
    product: { id: String(kit._id), slug: kit.slug, name: kit.name, revision },
    variant: variantData(variant, variantStock), quantity, totalServings: variant.servings * quantity,
    addOns: priced.addOns.map(({ code, name, quantity: count, unitAmountMinor }) => ({
      id: code, name, quantity: count, unitAmountMinor, amountMinor: multiplyMinor(unitAmountMinor, count),
    })),
    currency: kit.currency, baseMinor: priced.baseMinor, addOnsMinor: priced.addOnsMinor, kitMinor: priced.unitAmountMinor,
    subtotalMinor: sumMinor([multiplyMinor(priced.unitAmountMinor, quantity)]),
    ingredients: scaleIngredients(recipe, variant.servings, names),
    nutrition: { perServing: nutritionPerServing(recipe), perKit: nutritionPerKit(recipe, variant.servings), withExtras: total, incomplete },
    availability: stock, canOrder: stock.state === "AVAILABLE", maxQuantity: limit, warnings, quotedAt: new Date(),
  };
}

/* ---------- Reviews and plans ---------- */

async function listReviews(slug, cursor) {
  const { _id } = await requirePublished(slug);
  const filter = { mealKit: _id, status: "published", ...(cursor && { _id: { $lt: cursor } }) };
  const rows = await Review.find(filter).select("title body rating createdAt").sort({ _id: -1 }).limit(13).lean();
  return { data: rows.slice(0, 12), meta: { nextCursor: rows.length === 13 ? String(rows[11]._id) : null } };
}

async function listPlans({ cursor, limit }) {
  const rows = await SubscriptionPlan.find({ status: "published", ...(cursor && { code: { $gt: cursor } }) }).sort({ code: 1 }).limit(limit + 1).lean();
  const entries = rows.slice(0, limit);
  return {
    data: entries.map((plan) => ({
      id: String(plan._id), code: plan.code, version: plan.version, name: plan.name, description: plan.description, mealsPerBox: plan.mealsPerBox,
      servingsPerMeal: plan.servingsPerMeal, intervalWeeks: plan.intervalWeeks, selectionCutoffHours: plan.selectionCutoffHours,
      priceMinor: plan.priceMinor, currency: plan.currency,
    })),
    meta: { nextCursor: rows.length > limit ? entries.at(-1).code : null },
  };
}

export const catalog = {
  listCategories, listProducts, getProduct, previewProduct, suggestions, related, listCollections, availability, quote, listReviews, listPlans,
};
