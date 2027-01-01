import { Category, MealKit } from "../models/index.js";
import { closestWord, nameKey, queryWords, synonymsOf, toWords } from "../utils/search-words.js";

// Stops a slow query instead of letting it hold a database connection.
const maxTimeMS = 3000;
// Records from before Phase 4 have no recipe. They stay hidden until `npm run db:catalog` converts them.
const published = { status: "published", recipe: { $type: "objectId" } };

/* ---------- Words ---------- */

/**
 * Turns typed text into terms. Each term lists the words that satisfy it: what was typed (as the
 * start of a word), its synonyms, or the closest known word when nothing starts with it.
 */
export async function readQuery(text) {
  const words = queryWords(text);
  if (!words.length) return { key: "", terms: [], corrections: {} };
  const terms = words.map((typed) => ({ typed, prefix: typed, alternatives: [typed, ...synonymsOf(typed)] }));
  const known = await Promise.all(terms.map((term) => MealKit.exists({ ...published, ...wordCondition(term) }).maxTimeMS(maxTimeMS)));
  const corrections = {};
  // Only a word that matches nothing needs the list of all words.
  if (known.some((found) => !found)) {
    const vocabulary = await MealKit.distinct("facts.words", published).maxTimeMS(maxTimeMS);
    for (const [index, term] of terms.entries()) {
      const closest = known[index] ? null : closestWord(term.typed, vocabulary);
      if (!closest) continue;
      corrections[term.typed] = closest;
      terms[index] = { ...term, prefix: closest, alternatives: [closest, ...synonymsOf(closest)] };
    }
  }
  // With a filler word such as "kit" removed, the full name still counts as an exact match.
  return { key: nameKey(terms.map(({ prefix }) => prefix).join(" ")), terms, corrections };
}

// Words contain only letters, marks, and digits, so they are safe inside a pattern.
const wordCondition = ({ prefix, alternatives }) => ({
  "facts.words": { $in: [new RegExp(`^${prefix}`), ...alternatives.filter((word) => word !== prefix)] },
});

/** Exact name, then start of the name, then whole words in the name, then category and recipe, then the rest. */
function relevance({ key, terms }) {
  const literal = (value) => ({ $literal: value });
  const wholeWord = (field, words) => ({ $gt: [{ $size: { $setIntersection: [{ $ifNull: [field, []] }, literal(words)] } }, 0] });
  const startsWith = (field, prefix) => ({ $anyElementTrue: [{ $map: {
    input: { $ifNull: [field, []] }, in: { $eq: [{ $substrCP: ["$$this", 0, [...prefix].length] }, literal(prefix)] },
  } }] });
  return { $add: [
    { $cond: [{ $eq: ["$facts.name", literal(key)] }, 1000, { $cond: [{ $eq: [{ $indexOfCP: [{ $ifNull: ["$facts.name", ""] }, literal(key)] }, 0] }, 500, 0] }] },
    ...terms.map(({ prefix, alternatives }) => ({ $switch: {
      branches: [
        { case: wholeWord("$facts.nameWords", alternatives), then: 40 },
        { case: startsWith("$facts.nameWords", prefix), then: 30 },
        { case: wholeWord("$facts.labelWords", alternatives), then: 20 },
        { case: startsWith("$facts.labelWords", prefix), then: 15 },
      ],
      default: 5,
    } })),
  ] };
}

/* ---------- Filters ---------- */

// `inStock` lists the serving sizes that can be ordered now. It comes from the ingredient batches, never from the product.
function variantCondition({ servings, minPriceMinor, maxPriceMinor, available, inStock }, { ignore } = {}) {
  const price = ignore === "price" ? {} : {
    ...(minPriceMinor !== undefined && { $gte: minPriceMinor }), ...(maxPriceMinor !== undefined && { $lte: maxPriceMinor }),
  };
  return {
    enabled: true,
    ...(servings?.length && ignore !== "servings" && { servings: { $in: servings } }),
    ...(Object.keys(price).length && { priceMinor: price }),
    ...(available === true && { sku: { $in: inStock } }),
  };
}

// The same rule as `variantCondition`, for one element inside an aggregation.
function eligibleVariants(filters) {
  const { servings, minPriceMinor, maxPriceMinor, available, inStock } = filters;
  return { $filter: { input: "$configurations", cond: { $and: [
    "$$this.enabled",
    ...(servings?.length ? [{ $in: ["$$this.servings", servings] }] : []),
    ...(minPriceMinor !== undefined ? [{ $gte: ["$$this.priceMinor", minPriceMinor] }] : []),
    ...(maxPriceMinor !== undefined ? [{ $lte: ["$$this.priceMinor", maxPriceMinor] }] : []),
    ...(available === true ? [{ $in: ["$$this.sku", inStock] }] : []),
  ] } } };
}

/** One condition per filter group, so that each facet can leave its own group out. */
function conditions(filters) {
  const { category, diet, preference, excludeAllergen, maxCookingMinutes, spice, difficulty, featured, minRating, available, inStock } = filters;
  const oneOf = (field, values) => values?.length ? { [field]: { $in: values } } : null;
  const groups = {
    category: oneOf("facts.categories", category),
    diet: oneOf("facts.diet", diet),
    preference: oneOf("facts.tags", preference),
    // A product without a reviewed allergen list never passes: missing information is not "free from".
    allergen: excludeAllergen?.length ? { "facts.allergensKnown": true, "facts.allergens": { $nin: excludeAllergen } } : null,
    minutes: maxCookingMinutes !== undefined ? { "facts.minutes": { $lte: maxCookingMinutes } } : null,
    spice: oneOf("facts.spice", spice),
    difficulty: oneOf("facts.difficulty", difficulty),
    featured: featured !== undefined ? { featured } : null,
    rating: minRating !== undefined ? { ratingAverage: { $gte: minRating } } : null,
    available: available === false ? { configurations: { $not: { $elemMatch: { enabled: true, sku: { $in: inStock } } } } } : null,
  };
  return Object.fromEntries(Object.entries(groups).filter(([, condition]) => condition));
}

export function matchStage(filters, terms, { without, ignore } = {}) {
  const groups = Object.entries(conditions(filters)).filter(([name]) => name !== without).map(([, condition]) => condition);
  // Serving size and price must hold for the same variant, never for two different ones.
  return { $and: [published, ...terms.map(wordCondition), ...groups, { configurations: { $elemMatch: variantCondition(filters, { ignore }) } }] };
}

/* ---------- Order ---------- */

// The only sort orders a request can ask for. Every one ends with the unique slug.
const sorts = {
  relevance: { score: -1, featured: -1, sortOrder: 1, slug: 1 },
  featured: { featured: -1, sortOrder: 1, slug: 1 },
  price_asc: { "offer.priceMinor": 1, slug: 1 },
  price_desc: { "offer.priceMinor": -1, slug: 1 },
  cooking_time: { "facts.minutes": 1, slug: 1 },
  newest: { publishedAt: -1, slug: 1 },
  rating: { ratingAverage: -1, ratingCount: -1, slug: 1 },
};
export const sortNames = Object.keys(sorts);

// The variant a card shows: the cheapest one that matches the filters, preferring one that can be ordered.
const cheapestOffer = (inStock) => [
  { $set: { eligible: { $sortArray: { input: "$eligible", sortBy: { priceMinor: 1, servings: 1, sku: 1 } } } } },
  { $set: { offer: { $ifNull: [
    { $first: { $filter: { input: "$eligible", cond: { $in: ["$$this.sku", inStock] } } } }, { $first: "$eligible" },
  ] } } },
];
const listFields = {
  slug: 1, name: 1, shortDescription: 1, description: 1, photos: { $slice: ["$photos", 1] }, currency: 1, featured: 1,
  configurations: 1, recipe: 1, ratingAverage: 1, ratingCount: 1, facts: 1, offer: 1,
  eligible: { $map: { input: "$eligible", in: "$$this.sku" } },
};

/* ---------- Search ---------- */

/** The offer is worked out for one page only, unless the order depends on its price. */
export function pageStages(match, { filters, search, order, page, limit }) {
  const offer = [{ $set: { eligible: eligibleVariants(filters) } }, ...cheapestOffer(filters.inStock)];
  const byPrice = order.startsWith("price_");
  return [
    { $match: match },
    ...(order === "relevance" ? [{ $set: { score: relevance(search) } }] : []),
    ...(byPrice ? offer : []),
    { $sort: sorts[order] },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    ...(byPrice ? [] : offer),
    { $project: listFields },
  ];
}

/** `inStock` is the list of serving sizes that can be ordered, from `stockView`. */
export async function searchProducts({ q, sort, page, limit, ...chosen }, inStock = []) {
  const filters = { ...chosen, inStock };
  const search = await readQuery(q);
  const { terms } = search;
  if (q && !terms.length) return { rows: [], total: 0, facets: await readFacets(filters, []), search, sort: "featured" };
  const order = sort === "relevance" && !terms.length ? "featured" : sort ?? (terms.length ? "relevance" : "featured");
  const match = matchStage(filters, terms);
  const [rows, total, facets] = await Promise.all([
    MealKit.aggregate(pageStages(match, { filters, search, order, page, limit })).option({ maxTimeMS }),
    MealKit.countDocuments(match).maxTimeMS(maxTimeMS),
    readFacets(filters, terms),
  ]);
  return { rows, total, facets, search, sort: order };
}

/** Counts per choice. Each group ignores its own selection, so the numbers show what adding a choice gives. */
async function readFacets(filters, terms) {
  const count = (field) => [{ $unwind: `$${field}` }, { $group: { _id: `$${field}`, count: { $sum: 1 } } }];
  const only = (options, stages) => [{ $match: matchStage(filters, [], options) }, ...stages];
  // Every facet needs these, so they run once, before the facets, where an index can help.
  const { minutes, featured, rating, available } = conditions(filters);
  const shared = [published, ...terms.map(wordCondition), ...[minutes, featured, rating, available].filter(Boolean)];
  const variantsWithout = (ignore) => [
    { $unwind: "$configurations" },
    { $match: Object.fromEntries(Object.entries(variantCondition(filters, { ignore })).map(([field, value]) => [`configurations.${field}`, value])) },
  ];
  const [[found], categories] = await Promise.all([
    MealKit.aggregate([
      { $match: { $and: shared } },
      { $project: { status: 1, recipe: 1, "facts.categories": 1, "facts.diet": 1, "facts.tags": 1, "facts.spice": 1, "facts.difficulty": 1, "facts.minutes": 1, "facts.allergens": 1, "facts.allergensKnown": 1, featured: 1, ratingAverage: 1, "configurations.sku": 1, "configurations.enabled": 1, "configurations.servings": 1, "configurations.priceMinor": 1 } },
      { $facet: {
        category: only({ without: "category" }, count("facts.categories")),
        diet: only({ without: "diet" }, count("facts.diet")),
        preference: only({ without: "preference" }, count("facts.tags")),
        spice: only({ without: "spice" }, count("facts.spice")),
        difficulty: only({ without: "difficulty" }, count("facts.difficulty")),
        servings: only({ ignore: "servings" }, [
          ...variantsWithout("servings"),
          { $group: { _id: { servings: "$configurations.servings", product: "$_id" } } },
          { $group: { _id: "$_id.servings", count: { $sum: 1 } } },
        ]),
        price: only({ ignore: "price" }, [
          ...variantsWithout("price"),
          { $group: { _id: null, minMinor: { $min: "$configurations.priceMinor" }, maxMinor: { $max: "$configurations.priceMinor" } } },
        ]),
        reviewed: only({ without: "allergen" }, [{ $match: { "facts.allergensKnown": true } }, { $count: "count" }]),
        allergen: only({ without: "allergen" }, [{ $match: { "facts.allergensKnown": true } }, ...count("facts.allergens")]),
      } },
    ]).option({ maxTimeMS }),
    Category.find({ status: "published" }).select("slug name").sort({ sortOrder: 1, slug: 1 }).lean(),
  ]);
  const options = (rows) => rows.map(({ _id, count: total }) => ({ value: _id, count: total })).sort((a, b) => a.value < b.value ? -1 : 1);
  const perCategory = new Map(found.category.map(({ _id, count: total }) => [_id, total]));
  const reviewed = found.reviewed[0]?.count ?? 0;
  return {
    categories: categories.map(({ slug, name }) => ({ value: slug, label: name, count: perCategory.get(slug) ?? 0 })),
    diets: options(found.diet).filter(({ value }) => value !== "unspecified"),
    preferences: options(found.preference),
    spice: options(found.spice),
    difficulties: options(found.difficulty),
    servings: options(found.servings),
    price: found.price[0] ? { minMinor: found.price[0].minMinor, maxMinor: found.price[0].maxMinor } : null,
    // `count` is how many products with a reviewed list remain when this allergen is excluded.
    allergens: { reviewed, options: options(found.allergen).map(({ value, count: containing }) => ({ value, count: reviewed - containing })) },
  };
}

/* ---------- Suggestions ---------- */

export async function suggest(q, { products = 5, categories = 3 } = {}) {
  const search = await readQuery(q);
  if (!search.terms.length) return { products: [], categories: [] };
  const [rows, labels] = await Promise.all([
    MealKit.aggregate([
      { $match: { $and: [published, ...search.terms.map(wordCondition)] } },
      { $set: { score: relevance(search) } },
      { $sort: sorts.relevance },
      { $limit: products },
      { $project: { slug: 1, name: 1, photo: { $first: "$photos" } } },
    ]).option({ maxTimeMS }),
    Category.find({ status: "published" }).select("slug name").sort({ sortOrder: 1, slug: 1 }).lean(),
  ]);
  const matching = labels.filter(({ name }) => {
    const words = toWords(name);
    return search.terms.every(({ prefix, alternatives }) => words.some((word) => word.startsWith(prefix) || alternatives.includes(word)));
  });
  return { products: rows, categories: matching.slice(0, categories).map(({ slug, name }) => ({ slug, name })) };
}

/* ---------- Related products ---------- */

const clash = { vegetarian: ["egg", "non-vegetarian"], egg: ["non-vegetarian"] };

/**
 * Other published products, best match first. Points: shared category 4, same diet 2, each shared
 * preference 1, same spice 1, cooking time within 10 minutes 1. A meal marked vegetarian never leads
 * to one marked with egg or meat. Products without points fill the remaining places in catalogue order.
 */
export function relatedProducts({ _id, facts = {} }, limit, inStock = []) {
  const literal = (value) => ({ $literal: value });
  const shared = (field, values) => ({ $size: { $setIntersection: [{ $ifNull: [field, []] }, literal(values ?? [])] } });
  const point = (condition, value) => ({ $cond: [condition, value, 0] });
  return MealKit.aggregate([
    { $match: { ...published, _id: { $ne: _id }, "configurations.enabled": true, ...(clash[facts.diet] && { "facts.diet": { $nin: clash[facts.diet] } }) } },
    { $set: { eligible: eligibleVariants({}), shared: { $setIntersection: [{ $ifNull: ["$facts.categories", []] }, literal(facts.categories ?? [])] } } },
    { $set: { score: { $add: [
      point({ $gt: [{ $size: "$shared" }, 0] }, 4),
      ...(facts.diet && facts.diet !== "unspecified" ? [point({ $eq: ["$facts.diet", facts.diet] }, 2)] : []),
      shared("$facts.tags", facts.tags),
      ...(facts.spice ? [point({ $eq: ["$facts.spice", facts.spice] }, 1)] : []),
      ...(facts.minutes ? [point({ $lte: [{ $abs: { $subtract: ["$facts.minutes", facts.minutes] } }, 10] }, 1)] : []),
    ] } } },
    { $sort: sorts.relevance },
    { $limit: limit },
    ...cheapestOffer(inStock),
    { $project: { ...listFields, shared: 1, score: 1 } },
  ]).option({ maxTimeMS });
}

/* ---------- Collections ---------- */

// Ready-made filters. A collection is offered only while products match its rule.
const collections = [
  { id: "quick", name: "Quick meals", rule: "15 minutes of cooking or less", filters: { maxCookingMinutes: 15 } },
  { id: "vegetarian", name: "Vegetarian", rule: "Recipes marked vegetarian", filters: { diet: ["vegetarian"] } },
  { id: "family", name: "Family meals", rule: "Boxes for 4 people", filters: { servings: [4] } },
  { id: "budget", name: "₹200 or less", rule: "At least one serving size costs ₹200 or less", filters: { maxPriceMinor: 20_000 } },
  { id: "featured", name: "Chosen by FOODBOX", rule: "Picked by our team", filters: { featured: true } },
];

export async function listCollections() {
  const [found] = await MealKit.aggregate([
    { $match: published },
    { $project: { status: 1, recipe: 1, facts: 1, featured: 1, "configurations.enabled": 1, "configurations.servings": 1, "configurations.priceMinor": 1 } },
    { $facet: Object.fromEntries(collections.map(({ id, filters }) => [id, [{ $match: matchStage(filters, []) }, { $count: "count" }]])) },
  ]).option({ maxTimeMS });
  return collections.map((entry) => ({ ...entry, count: found[entry.id][0]?.count ?? 0 })).filter(({ count }) => count > 0);
}
