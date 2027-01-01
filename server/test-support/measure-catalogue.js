// Times the public catalogue on generated products and shows which index each query uses.
// Usage: npm run measure:catalogue -- 3000. It needs FOODBOX_TEST_MONGODB_URI and drops its own database afterwards.
import { performance } from "node:perf_hooks";
import mongoose from "mongoose";
import * as models from "../src/models/index.js";
import { buildFacts } from "../src/services/catalog-facts.js";
import { loadUsable, usableFilter } from "../src/services/stock-allocation.js";
import { inventorySummary, listBatches, listMovements, listStock } from "../src/services/stock-reads.js";
import { forgetStockView, stockView } from "../src/services/stock-view.js";
import { matchStage, pageStages, readQuery, relatedProducts, searchProducts, suggest } from "../src/services/catalog-search.js";

const uri = process.env.FOODBOX_TEST_MONGODB_URI;
if (!uri) throw new Error("Set FOODBOX_TEST_MONGODB_URI to a disposable MongoDB replica set.");
const size = Number(process.argv[2] ?? 3000), rounds = 6;
const { AddOn, Category, Ingredient, InventoryAlert, InventoryReservation, MealKit, Recipe, StockBatch, StockMovement } = models;

// Always the same "random" numbers, so that two runs can be compared.
let seed = 7;
const random = (max) => { seed = (seed * 48271) % 2147483647; return seed % max; };
const pick = (list) => list[random(list.length)];
const styles = ["Butter", "Palak", "Kadai", "Tandoori", "Lemon", "Coconut", "Pepper", "Achari", "Malai", "Mint", "Garlic", "Tomato", "Smoky", "Royal", "Village", "Coastal"];
const mains = ["Paneer", "Chicken", "Dal", "Rajma", "Chole", "Aloo", "Gobi", "Mushroom", "Prawn", "Egg", "Tofu", "Fish"];
const dishes = ["Masala", "Curry", "Biryani", "Pulao", "Rice", "Tikka", "Korma", "Bhurji", "Wrap", "Salad", "Soup", "Noodles"];

const byId = (records) => new Map(records.map((record) => [String(record._id), record]));
const records = (Model, count, make) => Array.from({ length: count }, (_, index) => new Model(make(index)).toObject());
const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))];

function plan(explained) {
  const found = { indexes: new Set(), keys: 0, documents: 0, sorts: false };
  (function walk(node) {
    if (!node || typeof node !== "object") return;
    if (node.indexName) found.indexes.add(node.indexName);
    if (["SORT", "$sort"].includes(node.stage) || node.$sort) found.sorts = true;
    if (typeof node.totalDocsExamined === "number") { found.documents = Math.max(found.documents, node.totalDocsExamined); found.keys = Math.max(found.keys, node.totalKeysExamined); }
    for (const [name, value] of Object.entries(node)) if (!["rejectedPlans", "command"].includes(name)) walk(value);
  })(explained);
  return found;
}

try {
  await mongoose.connect(uri, { dbName: `foodbox_measure_${Date.now()}`, autoIndex: false, serverSelectionTimeoutMS: 5000 });
  const categories = records(Category, 20, (index) => ({ slug: `category-${index}`, name: `${dishes[index % 12]} Kits ${index}`, status: "published", sortOrder: index }));
  const ingredients = records(Ingredient, 150, (index) => ({ slug: `ingredient-${index}`, name: `${styles[index % 16]} ${mains[index % 12]} ${index}`, baseUnit: "g", allergenCodes: index % 5 ? [] : ["milk"] }));
  const recipes = records(Recipe, Math.ceil(size / 3), (index) => ({
    slug: `recipe-${index}`, name: `${pick(styles)} ${pick(mains)}`, servings: 2, cookMinutes: 10 + random(60), spiceLevel: 1 + random(5), difficulty: pick(["easy", "medium", "hard"]),
    dietType: pick(["vegetarian", "vegetarian", "non-vegetarian", "egg", "unspecified"]), steps: [{ text: "Cook." }],
    ingredients: [...new Set(Array.from({ length: 8 }, () => random(150)))].map((entry) => ({ ingredient: ingredients[entry]._id, amount: 100, unit: "g" })), ...(index % 4 && { allergenReviewedAt: new Date() }),
  }));
  const references = { categories: byId(categories), recipes: byId(recipes), ingredients: byId(ingredients) };
  const kits = records(MealKit, size, (index) => {
    const recipe = pick(recipes), price = 9900 + random(600) * 100;
    const kit = {
      slug: `product-${index}`, name: `${pick(styles)} ${pick(mains)} ${pick(dishes)} ${index}`, description: "Generated for a measurement.", recipe: recipe._id,
      categories: [...new Set([random(20), random(20)])].map((entry) => categories[entry]._id), photos: [{ url: "/dish.jpg", alt: "Dish" }],
      configurations: [2, 4].map((servings) => ({ sku: `KIT-${index}-${servings}`, label: `For ${servings}`, servings, priceMinor: price * servings / 2, enabled: true })),
      status: index % 10 ? "published" : "draft", featured: index % 40 === 0, sortOrder: random(100), publishedAt: new Date(Date.now() - random(1e9)),
    };
    return { ...kit, facts: buildFacts(kit, references) };
  });
  for (const [Model, list] of [[Category, categories], [Ingredient, ingredients], [Recipe, recipes], [MealKit, kits]]) await Model.collection.insertMany(list);
  // Forty batches of every ingredient. One in ten ingredients has run out.
  const now = Date.now(), day = 86_400_000;
  const batches = Array.from({ length: ingredients.length * 40 }, (_, index) => {
    const ingredient = ingredients[index % ingredients.length], gone = index % 10 === 0 || index % 4 === 0;
    return new StockBatch({
      reference: `FB-${index}`, ingredient: ingredient._id, operationId: `measure-${index}`, fingerprint: "0".repeat(64), unit: "g", receivedMilli: 5e6, onHandMilli: gone ? 0 : 5e6, reservedMilli: 0,
      costMinor: 10_000, receivedAt: new Date(now - random(60) * day), expiresOn: "2030-01-01", expiresAt: new Date(now + (random(60) - 5) * day), status: index % 25 ? "AVAILABLE" : "QUARANTINED",
    }).toObject();
  });
  const movements = batches.flatMap((batch) => Array.from({ length: 5 }, (_, index) => ({ operationId: `step-${index}`, type: index ? "RESERVATION" : "RECEIPT", batch: batch._id, ingredient: batch.ingredient, unit: "g", onHandDeltaMilli: index ? 0 : 5e6, reservedDeltaMilli: 0, createdAt: new Date(now - random(1e9)) })));
  await StockBatch.collection.insertMany(batches);
  await StockMovement.collection.insertMany(movements);
  await Promise.all([Category, Ingredient, AddOn, Recipe, MealKit, StockBatch, StockMovement, InventoryReservation, InventoryAlert].map((Model) => Model.createIndexes()));

  const base = { page: 1, limit: 12 };
  const queries = {
    "First page": base, "Page 50": { ...base, page: 50 }, "One category": { ...base, category: ["category-3"] },
    "Search \"paneer\"": { ...base, q: "paneer" }, "Search \"butter chicken\"": { ...base, q: "butter chicken" }, "Mistake \"chiken\"": { ...base, q: "chiken" },
    "Four filters": { ...base, category: ["category-3"], diet: ["vegetarian"], maxCookingMinutes: 30, maxPriceMinor: 40_000 },
    "Allergen left out": { ...base, excludeAllergen: ["milk"] }, "Lowest price": { ...base, sort: "price_asc" }, "Newest": { ...base, sort: "newest" }, "Quickest": { ...base, sort: "cooking_time" },
  };
  const rows = [];
  const time = async (work) => {
    const times = [];
    await work();
    for (let round = 0; round < rounds; round += 1) { const start = performance.now(); await work(); times.push(performance.now() - start); }
    return { p50: percentile(times, 0.5).toFixed(1), p95: percentile(times, 0.95).toFixed(1) };
  };
  for (const [name, query] of Object.entries(queries)) {
    const { page, limit, q, sort, ...chosen } = query;
    const { available: inStock } = await stockView();
    const filters = { ...chosen, inStock };
    const search = await readQuery(q);
    const order = sort ?? (q ? "relevance" : "featured");
    const stages = pageStages(matchStage(filters, search.terms), { filters, search, order, page, limit });
    const { indexes, keys, documents, sorts } = plan(await MealKit.collection.aggregate(stages).explain("executionStats"));
    const { total } = await searchProducts(query, inStock);
    rows.push({ query: name, matches: total, ...await time(() => searchProducts(query, inStock)), index: [...indexes].join(", "), keys, documents, sortsInMemory: sorts });
  }
  // The same page without a stock list shows what the stock costs on this computer.
  const { available: orderable } = await stockView();
  for (const [name, list] of [["with", orderable], ["without", []]]) rows.push({ query: `Lowest price, ${name} stock`, ...await time(() => searchProducts({ ...base, sort: "price_asc" }, list)) });
  rows.push({ query: "Can be ordered now", ...await time(() => searchProducts({ ...base, available: true }, orderable)) });
  const kit = await MealKit.findOne({ status: "published" }).lean();
  rows.push({ query: "Suggestions \"pan\"", ...await time(() => suggest("pan")) }, { query: "Related meals", ...await time(() => relatedProducts(kit, 4, orderable)) });
  console.log(`${size} generated products, ${kits.filter(({ status }) => status === "published").length} published. Milliseconds in this process, ${rounds} runs each, including facets and totals.`);
  console.table(rows);

  const some = ingredients.slice(1, 9).map(({ _id }) => _id), until = new Date();
  const explain = async (query) => { const { indexes, keys, documents, sorts } = plan(await query.explain("executionStats")); return { index: [...indexes].join(", "), keys, documents, sortsInMemory: sorts }; };
  const newest = { createdAt: -1, _id: -1 };
  console.log(`${batches.length} generated batches, ${movements.length} movements.`);
  console.table([
    { query: "Stock of all products, not cached", ...await time(() => { forgetStockView(); return stockView(); }) },
    { query: "Usable batches for 8 ingredients", ...await time(() => loadUsable(some, until)), ...await explain(StockBatch.collection.find({ ingredient: { $in: some }, onHandMilli: { $gt: 0 }, ...usableFilter(until, []), $expr: { $gt: ["$onHandMilli", "$reservedMilli"] } })) },
    { query: "Overdue holds", ...await explain(InventoryReservation.collection.find({ state: "HELD", expiresAt: { $lte: until } }).sort({ expiresAt: 1, _id: 1 }).limit(200)) },
    { query: "Batches of one ingredient", ...await time(() => listBatches({ ingredient: String(some[0]), sort: "received", page: 1, limit: 25 })), ...await explain(StockBatch.collection.find({ ingredient: some[0] }).sort({ receivedAt: -1, _id: -1 }).limit(25)) },
    { query: "Movements of one ingredient", ...await time(() => listMovements({ ingredient: String(some[0]), page: 1, limit: 25 })), ...await explain(StockMovement.collection.find({ ingredient: some[0] }).sort(newest).limit(25)) },
    { query: "All movements, newest first", ...await time(() => listMovements({ page: 1, limit: 25 })), ...await explain(StockMovement.collection.find().sort(newest).limit(25)) },
    { query: "Ingredient stock table", ...await time(() => listStock({ page: 1, limit: 25 })) },
    { query: "Dashboard summary", ...await time(() => inventorySummary()) },
  ]);
} finally {
  if (mongoose.connection.name?.startsWith("foodbox_measure_")) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
