import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, needsMongo, startApi } from "../test-support/api.js";
import { catalogueApi, sampleCatalogue } from "../test-support/catalogue.js";

test("public catalogue against MongoDB", needsMongo, async (t) => {
  const api = await startApi(t, "search");
  const admin = await catalogueApi(api);
  const { products, categories, addOns } = await sampleCatalogue(admin);
  const guest = browser(api.base);
  const read = async (path, status = 200) => {
    const response = await fetch(api.base + path);
    const reply = await response.json();
    assert.equal(response.status, status, `${path} ${JSON.stringify(reply.error)}`);
    return status === 200 ? reply : reply.error;
  };
  const list = async (query) => read(`/products?${query}`);
  const slugs = async (query) => (await list(query)).data.map(({ slug }) => slug);
  const values = (options) => Object.fromEntries(options.map(({ value, count }) => [value, count]));

  await t.test("search finds names, parts of words, categories, recipes, and ingredients", async () => {
    assert.deepEqual(await slugs("q=Palak%20Paneer%20Kit"), ["palak-paneer"]);
    assert.deepEqual(await slugs("q=PALAK"), ["palak-paneer"]);
    assert.deepEqual(await slugs("q=chick"), ["chicken-curry"]);
    assert.deepEqual(await slugs("q=masala%20butter"), ["paneer-butter-masala"], "Word order does not matter.");
    assert.deepEqual(await slugs("q=cashew"), ["paneer-butter-masala"]);
    assert.deepEqual(await slugs("q=bowls"), ["lemon-rice"], "Category names count.");
    assert.deepEqual((await slugs("q=vegetarian")).sort(), ["chicken-curry", "lemon-rice", "palak-paneer", "paneer-butter-masala"], "Both diet types contain the word.");
    assert.deepEqual(await slugs("q=paneer%20chicken"), [], "Every word must match.");
  });

  await t.test("results are ordered by how well they match, and always the same way", async () => {
    assert.deepEqual(await slugs("q=paneer"), ["paneer-butter-masala", "palak-paneer", "egg-bhurji"], "Name first, and an ingredient last.");
    assert.equal((await slugs("q=palak%20paneer"))[0], "palak-paneer");
    assert.equal((await list("q=paneer")).meta.sort, "relevance");
    for (let round = 0; round < 3; round += 1) assert.deepEqual(await slugs("q=curry"), ["chicken-curry", "paneer-butter-masala"]);
  });

  await t.test("synonyms and small mistakes help, and corrections are reported", async () => {
    assert.deepEqual(await slugs("q=chawal"), ["lemon-rice"]);
    assert.deepEqual(await slugs("q=spinach"), ["palak-paneer"]);
    const corrected = await list("q=chiken");
    assert.deepEqual([corrected.data.map(({ slug }) => slug), corrected.meta.corrections], [["chicken-curry"], [{ from: "chiken", to: "chicken" }]]);
    assert.deepEqual((await list("q=chicken")).meta.corrections, []);
    const nothing = await list("q=pizza");
    assert.deepEqual([nothing.data, nothing.meta.total, nothing.meta.corrections], [[], 0, []]);
  });

  await t.test("drafts never appear, and special characters are plain text", async () => {
    for (const path of ["q=secret", "q=secret%20dal", "category=curry"]) assert.ok(!(await slugs(path)).includes("secret-dal"), path);
    await read("/products/secret-dal", 404);
    await read("/products/secret-dal/related", 404);
    for (const q of [".*", "%5B", "(", "%5E%24", "%24where", "%5C", "%22%27"]) assert.deepEqual(await slugs(`q=${q}`), [], q);
    for (const query of ["q[$ne]=x", "category[$gt]=", "sort=__v", "sort[$gt]=1", "spice=1&spice[$gt]=0"]) assert.equal((await read(`/products?${query}`, 422)).code, "VALIDATION_ERROR", query);
  });

  await t.test("filters combine: any value in a group, every group together", async () => {
    assert.equal((await list("")).meta.total, 5);
    assert.deepEqual((await slugs("category=paneer&category=rice")).sort(), ["lemon-rice", "palak-paneer", "paneer-butter-masala"]);
    assert.deepEqual(await slugs("diet=egg"), ["egg-bhurji"]);
    assert.deepEqual((await slugs("diet=egg&diet=non-vegetarian")).sort(), ["chicken-curry", "egg-bhurji"]);
    assert.deepEqual(await slugs("preference=vegan"), ["lemon-rice"]);
    assert.deepEqual((await slugs("maxCookingMinutes=15")).sort(), ["egg-bhurji", "lemon-rice"]);
    assert.deepEqual((await slugs("spice=3&spice=4")).sort(), ["chicken-curry", "egg-bhurji", "paneer-butter-masala"]);
    assert.deepEqual(await slugs("difficulty=easy&diet=vegetarian&maxCookingMinutes=15"), ["lemon-rice"]);
    assert.deepEqual(await slugs("category=curry&diet=vegetarian&q=paneer"), ["paneer-butter-masala"]);
    assert.deepEqual(await slugs("category=quick&diet=non-vegetarian"), []);
    assert.deepEqual(await slugs("featured=true"), ["palak-paneer"]);
  });

  await t.test("price and servings must hold for the same serving size", async () => {
    assert.deepEqual(await slugs("servings=4&maxPriceMinor=20000"), [], "Chicken Curry costs 199 for one person and 699 for four.");
    const four = await list("servings=4&maxPriceMinor=70000");
    assert.deepEqual(four.data.map(({ slug, offer, matching }) => [slug, offer.servings, offer.priceMinor, matching.length]), [["chicken-curry", 4, 69900, 1]]);
    const [palak] = (await list("servings=4&q=palak")).data;
    assert.deepEqual([palak.offer.priceMinor, palak.priceRange, palak.variants.length], [89900, { minMinor: 89900, maxMinor: 89900 }, 2]);
    assert.deepEqual((await list("q=butter")).data[0].offer.servings, 2, "The cheaper size for four cannot be ordered now.");
    assert.deepEqual((await slugs("available=true&servings=2")).sort(), ["lemon-rice", "palak-paneer", "paneer-butter-masala"]);
    assert.deepEqual((await slugs("available=true&servings=4")).sort(), ["chicken-curry", "palak-paneer"], "75 g of cashew is not enough for the large butter masala.");
    assert.equal((await read("/products?minPriceMinor=500&maxPriceMinor=400", 422)).details[0].field, "query.maxPriceMinor");
  });

  await t.test("excluding an allergen leaves out products that were not reviewed", async () => {
    assert.deepEqual((await slugs("excludeAllergen=milk")).sort(), ["chicken-curry", "lemon-rice"]);
    assert.deepEqual((await slugs("excludeAllergen=tree-nuts")).sort(), ["chicken-curry", "lemon-rice", "palak-paneer"]);
    assert.deepEqual((await slugs("excludeAllergen=tree-nuts&excludeAllergen=milk")).sort(), ["chicken-curry", "lemon-rice"]);
    const { data } = await read("/products/egg-bhurji");
    assert.deepEqual(data.allergens, { codes: ["egg", "milk"], reviewed: false }, "Known warnings are still shown.");
  });

  await t.test("facet counts show what each choice gives with the other filters", async () => {
    const { facets } = (await list("diet=vegetarian")).meta;
    assert.deepEqual(values(facets.diets), { egg: 1, "non-vegetarian": 1, vegetarian: 3 }, "A group ignores its own choice.");
    assert.deepEqual(values(facets.categories), { paneer: 2, curry: 1, quick: 1, rice: 1 });
    assert.deepEqual(values(facets.servings), { 1: 1, 2: 3, 4: 2 });
    assert.deepEqual(facets.price, { minMinor: 8900, maxMinor: 103900 });
    assert.deepEqual([facets.allergens.reviewed, values(facets.allergens.options)], [3, { milk: 1, "tree-nuts": 2 }]);
    for (const [name, parameter] of [["categories", "category"], ["diets", "diet"], ["spice", "spice"], ["difficulties", "difficulty"], ["servings", "servings"]]) {
      for (const { value, count } of (await list("maxPriceMinor=60000")).meta.facets[name]) {
        assert.equal((await list(`maxPriceMinor=60000&${parameter}=${value}`)).meta.total, count, `${parameter}=${value}`);
      }
    }
    const priced = (await list("servings=4&maxPriceMinor=70000")).meta.facets;
    assert.deepEqual(values(priced.servings), { 1: 3, 2: 2, 4: 1 });
    assert.deepEqual(priced.price, { minMinor: 69900, maxMinor: 99900 });
  });

  await t.test("sorting and pages are stable, bounded, and honest at the end", async () => {
    assert.deepEqual(await slugs("sort=price_asc"), ["lemon-rice", "egg-bhurji", "chicken-curry", "palak-paneer", "paneer-butter-masala"]);
    assert.deepEqual((await slugs("sort=price_desc")).at(0), "paneer-butter-masala");
    assert.deepEqual(await slugs("sort=cooking_time"), ["egg-bhurji", "lemon-rice", "palak-paneer", "paneer-butter-masala", "chicken-curry"]);
    assert.deepEqual((await slugs("sort=newest"))[0], "lemon-rice");
    assert.deepEqual(await slugs(""), ["palak-paneer", "paneer-butter-masala", "chicken-curry", "egg-bhurji", "lemon-rice"], "Featured first, then the display order.");
    assert.equal((await list("sort=relevance")).meta.sort, "featured", "Relevance needs a search.");
    const pages = await Promise.all([1, 2, 3].map((page) => list(`limit=2&page=${page}`)));
    assert.deepEqual(pages.flatMap(({ data }) => data.map(({ slug }) => slug)), await slugs(""));
    assert.deepEqual(pages.map(({ meta }) => [meta.page, meta.limit, meta.total, meta.totalPages, meta.hasNext, meta.hasPrevious]), [[1, 2, 5, 3, true, false], [2, 2, 5, 3, true, true], [3, 2, 5, 3, false, true]]);
    const beyond = await list("limit=2&page=9");
    assert.deepEqual([beyond.data, beyond.meta.total, beyond.meta.totalPages, beyond.meta.hasNext], [[], 5, 3, false]);
    assert.deepEqual((await list("category=rice&category=rice&sort=newest&limit=5")).meta.filters, { sort: "newest", category: ["rice"] });
  });

  await t.test("suggestions are short, published, and link to products and categories", async () => {
    const { data } = await read("/products/suggestions?q=pan");
    assert.deepEqual(data.products.map(({ slug }) => slug), ["paneer-butter-masala", "palak-paneer", "egg-bhurji"]);
    assert.deepEqual(data.categories, [{ slug: "paneer", name: "Paneer Kits" }]);
    assert.deepEqual(Object.keys(data.products[0]).sort(), ["image", "imageAlt", "name", "slug"]);
    assert.deepEqual((await read("/products/suggestions?q=secret")).data, { products: [], categories: [] });
    await read("/products/suggestions?q=p", 422);
    const strict = await api.listen(api.config, { limitScale: 0.03 });
    const replies = await Promise.all(Array.from({ length: 6 }, () => fetch(`${strict}/products/suggestions?q=pan`)));
    assert.ok(replies.some(({ status }) => status === 429));
    const quotes = await Promise.all(Array.from({ length: 6 }, () => fetch(`${strict}/products/palak-paneer/quote`, { method: "POST" })));
    assert.ok(quotes.some(({ status }) => status === 429), "Quotes have their own limit.");
  });

  await t.test("collections and related products follow stated rules", async () => {
    const collections = Object.fromEntries((await read("/products/collections")).data.map(({ id, count, filters }) => [id, { count, filters }]));
    for (const { count, filters } of Object.values(collections)) {
      assert.equal((await list(new URLSearchParams(Object.entries(filters).flatMap(([name, value]) => [value].flat().map((entry) => [name, entry]))))).meta.total, count);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(collections).map(([id, { count }]) => [id, count])), { quick: 2, vegetarian: 3, family: 3, budget: 3, featured: 1 });
    const related = (await read("/products/palak-paneer/related?limit=3")).data;
    assert.deepEqual(related.map(({ slug, reason }) => [slug, reason]), [["paneer-butter-masala", "Also in Paneer Kits"], ["lemon-rice", "Similar to this meal"]], "A vegetarian meal never leads to egg or meat.");
    assert.equal((await read("/products/chicken-curry/related?limit=1")).data.length, 1);
    await read("/products/chicken-curry/related?limit=50", 422);
  });

  await t.test("a product page carries scaled portions, nutrition, and only the extras that fit", async () => {
    const { data } = await read("/products/palak-paneer");
    const [two, four] = data.variants;
    assert.deepEqual(two.ingredients, [{ name: "Spinach puree", amount: 300, unit: "g" }, { name: "Paneer cubes", amount: 200, unit: "g" }, { name: "Onion", amount: 1, unit: "pc" }]);
    assert.deepEqual(four.ingredients.map(({ amount }) => amount), [600, 400, 2]);
    assert.deepEqual([data.nutritionPerServing, two.nutrition, four.nutrition], [{ energyKcal: 320, proteinG: 18 }, { energyKcal: 640, proteinG: 36 }, { energyKcal: 1280, proteinG: 72 }]);
    assert.deepEqual(data.addOns.map(({ id, minQuantity, maxQuantity }) => [id, minQuantity, maxQuantity]), [["extra-roti", 1, 4], ["raita", 2, 4]]);
    assert.deepEqual(data.allergens, { codes: ["milk"], reviewed: true });
    assert.equal((await read("/products/chicken-curry")).data.nutritionPerServing, null);
    const text = JSON.stringify(data);
    for (const secret of ["onHand", "batch", "supplier", "createdBy", "facts", "sourceNote", "__v", "checklist"]) assert.ok(!text.includes(secret), secret);
    const single = (await read("/products/lemon-rice")).data.variants[0];
    assert.deepEqual(single.ingredients[1], { name: "Lemon", amount: 1, exactAmount: 0.5, unit: "pc" });
  });

  await t.test("a quote is calculated from stored records and changes nothing", async () => {
    const { data: page } = await read("/products/palak-paneer");
    const body = (fields = {}) => ({ variantId: page.variants[0].id, quantity: 2, addOns: [{ addOnId: "extra-roti", quantity: 1 }], productRevision: page.revision, ...fields });
    const quote = (fields) => guest.post("/products/palak-paneer/quote", body(fields));
    const before = await api.models.MealKit.find().lean();
    const { status, data } = await quote();
    assert.equal(status, 200);
    assert.deepEqual([data.baseMinor, data.addOnsMinor, data.kitMinor, data.subtotalMinor, data.totalServings], [49800, 3900, 53700, 107400, 4]);
    assert.deepEqual(data.nutrition, { perServing: { energyKcal: 320, proteinG: 18 }, perKit: { energyKcal: 640, proteinG: 36 }, withExtras: { energyKcal: 750 }, incomplete: ["proteinG"] });
    assert.deepEqual([data.canOrder, data.warnings.map(({ code }) => code)], [true, ["NUTRITION_INCOMPLETE"]]);
    const { data: butter } = await read("/products/paneer-butter-masala");
    const small = { variantId: butter.variants.find(({ servings }) => servings === 2).id, addOns: [], productRevision: butter.revision };
    const limited = (await guest.post("/products/paneer-butter-masala/quote", { ...small, quantity: 2 })).data;
    assert.deepEqual([limited.canOrder, limited.maxQuantity, limited.availability.state, limited.availability.reason], [false, 1, "UNAVAILABLE", "QUANTITY"], "75 g of cashew is enough for one kit.");
    assert.deepEqual(await api.models.MealKit.find().lean(), before);
    assert.equal(await api.models.Cart.countDocuments(), 0);

    for (const [fields, field] of [
      [{ variantId: "NO-SUCH-SIZE" }, "body.variantId"], [{ addOns: [{ addOnId: "extra-roti", quantity: 5 }] }, "body.addOns.extra-roti"],
      [{ addOns: [{ addOnId: "raita", quantity: 1 }] }, "body.addOns.raita"], [{ addOns: [{ addOnId: "free-dessert", quantity: 1 }] }, "body.addOns.free-dessert"],
    ]) {
      const { status: code, error } = await quote(fields);
      assert.deepEqual([code, error.code, error.details[0].field], [422, "INVALID_SELECTION", field]);
    }
    for (const fields of [{ quantity: 0 }, { quantity: 26 }, { quantity: 1.5 }, { priceMinor: 1 }, { subtotalMinor: 1 }, { productRevision: "latest" }, { addOns: [{ addOnId: "extra-roti", quantity: 1, priceMinor: 0 }] }]) {
      assert.equal((await quote(fields)).error.code, "VALIDATION_ERROR", JSON.stringify(fields));
    }
    assert.equal((await guest.request("/products/palak-paneer/quote", { method: "POST", body: body() })).status, 403, "It needs a CSRF token like every other POST.");
    assert.equal((await guest.post("/products/secret-dal/quote", body())).error.code, "PRODUCT_NOT_FOUND");

    // A new add-on price makes the old page outdated.
    const roti = await admin.change("add-ons", addOns.roti, { priceMinor: 4500 });
    assert.deepEqual([(await quote()).status, (await quote()).error.code], [409, "PRODUCT_CHANGED"]);
    const { data: fresh } = await read("/products/palak-paneer");
    assert.equal((await quote({ productRevision: fresh.revision })).data.kitMinor, 54300);
    await admin.change("add-ons", roti, { priceMinor: 3900 });
  });

  await t.test("admin changes reach the public catalogue at once", async () => {
    let lemon = await admin.change("products", products["lemon-rice"], { name: "Zesty Rice" });
    assert.deepEqual(await slugs("q=zesty"), ["lemon-rice"]);
    await admin.change("categories", categories.rice, { name: "Comfort Bowls" });
    assert.deepEqual(await slugs("q=comfort"), ["lemon-rice"]);
    lemon = await admin.unpublish(lemon);
    assert.deepEqual(await slugs("q=zesty"), []);
    await read("/products/lemon-rice", 404);
    assert.equal((await list("")).meta.facets.categories.find(({ value }) => value === "rice").count, 0);
    await admin.publish(lemon);
    assert.deepEqual(await slugs("q=zesty"), ["lemon-rice"]);
  });
});
