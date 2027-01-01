import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, needsMongo, origin, startApi } from "../test-support/api.js";
import { catalogueApi, memoryMedia, photo, picture } from "../test-support/catalogue.js";

test("catalogue administration against MongoDB", needsMongo, async (t) => {
  const media = memoryMedia();
  const api = await startApi(t, "catalogue", { dependencies: { media } });
  const admin = await catalogueApi(api);
  const guest = browser(api.base);
  await api.account("catalogue-customer@example.test");
  await api.account("catalogue-agent@example.test", { role: "DELIVERY_AGENT" });
  const customer = await api.login("catalogue-customer@example.test");
  const agent = await api.login("catalogue-agent@example.test");
  const { AuditEvent, MealKit, MediaAsset, Order } = api.models;
  const fields = (reply) => reply.error.details.map(({ field }) => field);
  const refused = async (reply, status, code, field) => {
    const result = await reply;
    assert.deepEqual([result.status, result.error?.code], [status, code], JSON.stringify(result.error ?? result.data));
    if (field) assert.ok(fields(result).includes(field), JSON.stringify(result.error.details));
    return result.error;
  };
  let quick, side, spinach, milk, recipe, roti, product;

  await t.test("only admins get in, and writes need a CSRF token", async () => {
    const id = "a".repeat(24);
    for (const path of ["products", "categories", "ingredients", "recipes", "add-ons", "media/settings", `products/${id}`, `products/${id}/preview`]) {
      assert.equal((await guest.request(`/admin/${path}`)).status, 401, path);
      for (const client of [customer, agent]) assert.equal((await client.request(`/admin/${path}`)).status, 403, path);
    }
    for (const [method, path] of [
      ["POST", "products"], ["PATCH", `products/${id}`], ["DELETE", `products/${id}`], ["POST", `products/${id}/publish`], ["POST", `products/${id}/unpublish`],
      ["POST", "categories/reorder"], ["DELETE", `media/${id}`],
      ...["categories", "ingredients", "recipes", "add-ons", "suppliers"].flatMap((kind) => [["POST", kind], ["PATCH", `${kind}/${id}`], ["DELETE", `${kind}/${id}`]]),
    ]) {
      assert.equal((await customer.send(method, `/admin/${path}`, { version: 0 })).status, 403, `${method} ${path}`);
      assert.equal((await admin.client.request(`/admin/${path}`, { method, body: { version: 0 } })).error.code, "INVALID_CSRF", `${method} ${path}`);
    }
    assert.equal(await AuditEvent.countDocuments(), 0);
  });

  await t.test("categories: names, order, and a protected last category", async () => {
    quick = await admin.create("categories", { slug: "quick", name: "Quick Kits", state: "active" });
    side = await admin.create("categories", { slug: "side", name: "Side Dishes", state: "active" });
    assert.ok(side.sortOrder > quick.sortOrder, "A new category goes to the end.");
    assert.deepEqual([quick.state, quick.version, quick.usedBy], ["active", 0, []]);
    await refused(admin.send("POST", "/categories", { slug: "quick", name: "Another" }), 409, "CONFLICT", "body.slug");
    await refused(admin.send("POST", "/categories", { slug: "Not A Slug", name: "Bad" }), 422, "VALIDATION_ERROR", "body.slug");
    await refused(admin.send("POST", "/categories", { slug: "extra", name: "Extra", status: "published" }), 422, "VALIDATION_ERROR");
    const renamed = await admin.change("categories", quick, { name: "Fast Kits" });
    assert.equal(renamed.version, 1);
    await refused(admin.send("PATCH", `/categories/${quick.id}`, { name: "Older edit", version: 0 }), 409, "CATALOGUE_CHANGED");
    quick = await admin.change("categories", renamed, { name: "Fast Kits" });
    assert.equal(quick.version, 1, "Saving without a change writes nothing.");
    assert.equal((await guest.request("/categories")).data.find(({ slug }) => slug === "quick").name, "Fast Kits");
    const reordered = await admin.client.post("/admin/categories/reorder", { items: [side, quick].map(({ id, version }) => ({ id, version })) });
    assert.deepEqual(reordered.data.map(({ slug }) => slug), ["side", "quick"]);
    [side, quick] = reordered.data;
    await refused(admin.client.post("/admin/categories/reorder", { items: [{ id: side.id, version: 99 }] }), 409, "CATALOGUE_CHANGED");
  });

  await t.test("ingredients: units and allergens stay consistent with recipes", async () => {
    spinach = await admin.create("ingredients", { slug: "spinach", name: "Spinach", baseUnit: "g" });
    milk = await admin.create("ingredients", { slug: "milk", name: "Milk", baseUnit: "ml", displayUnit: "l", allergenCodes: ["milk"], allergensReviewed: true });
    assert.deepEqual([spinach.allergensReviewed, milk.allergensReviewed], [false, true]);
    await refused(admin.send("POST", "/ingredients", { slug: "bad", name: "Bad", baseUnit: "kg" }), 422, "VALIDATION_ERROR", "body.baseUnit");
    await refused(admin.send("POST", "/ingredients", { slug: "bad", name: "Bad", baseUnit: "g", displayUnit: "ml" }), 422, "VALIDATION_ERROR", "body.displayUnit");
    await refused(admin.send("POST", "/ingredients", { slug: "bad", name: "Bad", baseUnit: "g", allergenCodes: ["moon-dust"] }), 422, "VALIDATION_ERROR");
  });

  const recipeForm = (extra = {}) => ({
    slug: "palak", name: "Palak recipe", servings: 2, cookMinutes: 20, spiceLevel: 2, dietType: "vegetarian",
    ingredients: [{ ingredientId: spinach.id, amount: 0.3, unit: "kg" }, { ingredientId: milk.id, amount: 100, unit: "ml", note: "warm" }],
    steps: [{ text: "Blanch.", minutes: 5 }, { text: "Simmer." }], nutrition: { energyKcal: 320 }, allergensReviewed: true, ...extra,
  });

  await t.test("recipes: order, units, claims, and revisions", async () => {
    recipe = await admin.create("recipes", recipeForm());
    assert.deepEqual(recipe.ingredients.map(({ name, amount, unit, note }) => [name, amount, unit, note]), [["Spinach", 300, "g", undefined], ["Milk", 100, "ml", "warm"]]);
    assert.deepEqual([recipe.steps.map(({ text }) => text), recipe.revision, recipe.nutrition], [["Blanch.", "Simmer."], 1, { energyKcal: 320 }]);
    const invalid = (extra, field) => refused(admin.send("POST", "/recipes", recipeForm({ slug: "invalid", ...extra })), 422, "VALIDATION_ERROR", field);
    await invalid({ ingredients: [{ ingredientId: spinach.id, amount: 1, unit: "ml" }] }, "body.ingredients.0");
    await invalid({ ingredients: [{ ingredientId: "b".repeat(24), amount: 1, unit: "g" }] }, "body.ingredients.0");
    await invalid({ ingredients: [{ ingredientId: spinach.id, amount: 0, unit: "g" }] }, "body.ingredients.0.amount");
    await invalid({ ingredients: [spinach, spinach].map(({ id }) => ({ ingredientId: id, amount: 1, unit: "g" })) }, "body.ingredients");
    await invalid({ ingredients: [] }, "body.ingredients");
    await invalid({ steps: [] }, "body.steps");
    await invalid({ dietaryTags: ["dairy-free"] }, "body.dietaryTags");
    await invalid({ nutrition: { energyKcal: -1 } }, "body.nutrition.energyKcal");
    await invalid({ nutrition: { vitality: 5 } }, "body.nutrition");

    recipe = await admin.change("recipes", recipe, { steps: [{ text: "Simmer." }, { text: "Blanch." }, { text: "Serve." }] });
    assert.deepEqual([recipe.steps.map(({ text }) => text), recipe.revision, recipe.allergensReviewed], [["Simmer.", "Blanch.", "Serve."], 2, true]);
    recipe = await admin.change("recipes", recipe, { ingredients: [{ ingredientId: milk.id, amount: 100, unit: "ml" }, { ingredientId: spinach.id, amount: 300, unit: "g" }] });
    assert.equal(recipe.allergensReviewed, false, "New ingredients need a new allergen review.");
    recipe = await admin.change("recipes", recipe, { allergensReviewed: true });
    await refused(admin.send("PATCH", `/ingredients/${milk.id}`, { baseUnit: "g", displayUnit: "g", version: milk.version }), 409, "RECORD_IN_USE");
    const claims = await admin.create("recipes", recipeForm({ slug: "gluten-free", name: "Gluten-free recipe", dietaryTags: ["gluten-free"] }));
    const conflict = await refused(admin.send("PATCH", `/ingredients/${spinach.id}`, { allergenCodes: ["gluten"], version: spinach.version }), 409, "RECORD_IN_USE");
    assert.deepEqual(conflict.details, [{ field: "recipe", message: claims.name }]);
    const archived = await admin.archive("recipes", claims);
    assert.equal(archived.state, "archived");
    assert.equal((await admin.get("/recipes?state=active")).some(({ id }) => id === claims.id), false);
  });

  await t.test("add-ons: whole paise and sensible limits", async () => {
    roti = await admin.create("add-ons", { slug: "extra-roti", name: "Extra Roti", priceMinor: 3900, maxPerKit: 4 });
    assert.deepEqual([roti.minQuantity, roti.maxPerKit, roti.usedByCount], [1, 4, 0]);
    const invalid = (extra, field) => refused(admin.send("POST", "/add-ons", { slug: "invalid", name: "Bad", priceMinor: 100, ...extra }), 422, "VALIDATION_ERROR", field);
    await invalid({ priceMinor: -1 }, "body.priceMinor");
    await invalid({ priceMinor: 39.5 }, "body.priceMinor");
    await invalid({ minQuantity: 3, maxPerKit: 2 });
    await invalid({ maxPerKit: 11 }, "body.maxPerKit");
  });

  const variant = (extra = {}) => ({ label: "For two", servings: 2, priceMinor: 49800, enabled: true, ...extra });

  await t.test("products: a draft may be incomplete, and wrong values name their field", async () => {
    product = await admin.create("products", { slug: "palak-paneer", name: "Palak Paneer" });
    assert.deepEqual([product.status, product.variants, product.recipe, product.priceRange], ["draft", [], null, null]);
    const invalid = (extra, field) => refused(admin.send("PATCH", `/products/${product.id}`, { version: product.version, ...extra }), 422, "VALIDATION_ERROR", field);
    await invalid({ variants: [variant({ priceMinor: -100 })] }, "body.variants.0.priceMinor");
    await invalid({ variants: [variant({ priceMinor: 498.5 })] }, "body.variants.0.priceMinor");
    await invalid({ variants: [variant({ servings: 0 })] }, "body.variants.0.servings");
    await invalid({ variants: [variant({ servings: 2.5 })] }, "body.variants.0.servings");
    await invalid({ variants: [variant({ servings: 21 })] }, "body.variants.0.servings");
    await invalid({ variants: [variant({ compareAtMinor: 100 })] }, "body.variants");
    await invalid({ variants: [variant(), variant({ priceMinor: 1000 })] }, "body.variants");
    await invalid({ variants: [variant({ stockQuantity: 50 })] });
    await invalid({ status: "published" });
    await invalid({ photos: [{ url: "https://example.com/a.jpg", alt: "Hotlink" }] }, "body.photos");
    await invalid({ photos: [{ url: "javascript:alert(1)", alt: "Script" }] }, "body.photos.0.url");
    await invalid({ categoryIds: ["c".repeat(24)] }, "body.categoryIds");
    await invalid({ recipeId: "c".repeat(24) }, "body.recipeId");
    await invalid({ addOns: [{ addOnId: "c".repeat(24) }] }, "body.addOns.0");
    await invalid({ addOns: [{ addOnId: roti.id, maxQuantity: 9 }] }, "body.addOns.0");
    await invalid({ addOns: [{ addOnId: roti.id, variants: ["NO-SUCH-SIZE"] }] }, "body.addOns");
    await refused(admin.send("POST", "/products", { slug: "suggestions", name: "Reserved" }), 422, "VALIDATION_ERROR", "body.slug");
    await refused(admin.send("POST", "/products", { slug: "palak-paneer", name: "Twice" }), 409, "CONFLICT", "body.slug");
    assert.equal((await admin.get(`/products/${product.id}`)).version, 0);
  });

  await t.test("publishing needs a complete product, and the checklist says what is missing", async () => {
    const publish = () => admin.send("POST", `/products/${product.id}/publish`, { version: product.version });
    const missing = await refused(publish(), 422, "PUBLICATION_BLOCKED");
    assert.deepEqual(missing.details.map(({ field }) => field).sort(), ["categories", "description", "ingredients", "photos", "recipe", "steps", "variants"]);
    product = await admin.change("products", product, {
      description: "Spinach curry.", categoryIds: [quick.id], recipeId: recipe.id, photos: [photo], addOns: [{ addOnId: roti.id }],
      variants: [variant(), variant({ label: "For four", servings: 4, priceMinor: 0 })],
    });
    assert.deepEqual((await refused(publish(), 422, "PUBLICATION_BLOCKED")).details.map(({ field }) => field), ["variants"], "Every active size needs a price.");
    assert.deepEqual(product.variants.map(({ id, availability }) => [id, availability]), [["KIT-PALAK-PANEER-2", "UNAVAILABLE"], ["KIT-PALAK-PANEER-4", "UNAVAILABLE"]]);
    const [keep, four] = product.variants.map(({ availability: _, ...entry }) => entry);
    product = await admin.change("products", product, { variants: [{ ...keep, label: "Small box" }, { ...four, priceMinor: 89900 }] });
    assert.deepEqual(product.variants.map(({ id }) => id), ["KIT-PALAK-PANEER-2", "KIT-PALAK-PANEER-4"], "IDs survive a new name.");
    assert.equal((await guest.request("/products/palak-paneer")).status, 404);
    const preview = await admin.get(`/products/${product.id}/preview`);
    assert.equal(preview.variants[1].priceMinor, 89900);
    const people = [preview.name, (await customer.request(`/admin/products/${product.id}/preview`)).status];
    assert.deepEqual(people, ["Palak Paneer", 403], "A draft preview is for admins.");
    product = await admin.publish(product);
    assert.deepEqual([product.status, Boolean(product.publishedAt), product.createdBy, product.updatedBy], ["published", true, "Catalogue Admin", "Catalogue Admin"]);
    const open = (await guest.request("/products/palak-paneer")).data;
    assert.deepEqual(open.variants.map(({ priceMinor, available }) => [priceMinor, available]), [[49800, false], [89900, false]], "No stock recorded means it cannot be ordered.");
  });

  await t.test("a published product cannot lose something it needs", async () => {
    await refused(admin.send("PATCH", `/products/${product.id}`, { photos: [], version: product.version }), 422, "PUBLICATION_BLOCKED", "photos");
    await refused(admin.send("PATCH", `/products/${product.id}`, { variants: [], version: product.version }), 422, "PUBLICATION_BLOCKED", "variants");
    for (const [kind, record] of [["categories", quick], ["ingredients", spinach], ["recipes", recipe]]) {
      const error = await refused(admin.send("DELETE", `/${kind}/${record.id}`, { version: record.version }), 409, "RECORD_IN_USE");
      assert.deepEqual(error.details, [{ field: "product", message: "Palak Paneer" }], kind);
    }
    assert.deepEqual((await admin.get(`/ingredients/${spinach.id}`)).usedBy.map(({ type, name }) => [type, name]).at(-1), ["product", "Palak Paneer"]);
    // With a second category the first one may go.
    product = await admin.change("products", product, { categoryIds: [quick.id, side.id] });
    quick = await admin.archive("categories", quick);
    assert.deepEqual((await guest.request("/products/palak-paneer")).data.categories.map(({ slug }) => slug), ["side"]);
    quick = await admin.change("categories", quick, { state: "active" });
    // An archived add-on disappears for customers but blocks nothing.
    roti = await admin.archive("add-ons", roti);
    assert.deepEqual((await guest.request("/products/palak-paneer")).data.addOns, []);
    roti = await admin.change("add-ons", roti, { state: "active" });
    assert.equal((await guest.request("/products/palak-paneer")).data.addOns.length, 1);
  });

  await t.test("versions are protected, and a product has no stock count to set", async () => {
    assert.equal((await admin.send("PATCH", `/products/${product.id}/stock/${product.variants[0].id}`, { quantity: 2, version: product.version })).status, 404);
    const edits = await Promise.all(["First", "Second"].map((name) => admin.send("PATCH", `/products/${product.id}`, { name, version: product.version })));
    assert.deepEqual(edits.map(({ status }) => status).sort(), [200, 409], "Only one of two edits at the same moment is saved.");
    const before = edits.find(({ status }) => status === 200).data;
    product = await admin.change("products", before, { name: before.name });
    assert.deepEqual([product.version, product.revision], [before.version, before.revision]);
    product = await admin.change("products", product, { name: "Palak Paneer" });
    for (const { ingredientId } of recipe.ingredients) await admin.receive({ id: ingredientId }, 5000);
    product = await admin.get(`/products/${product.id}`);
    assert.equal(product.variants[0].availability, "AVAILABLE", "Stock of the ingredients is all it takes.");
  });

  await t.test("admin lists search as plain text, filter, and count pages", async () => {
    const list = async (query) => (await admin.client.request(`/admin/products?${query}`));
    assert.deepEqual((await list("q=PALAK")).data.map(({ slug }) => slug), ["palak-paneer"]);
    for (const query of ["q=.*", "q=%5B", "status=draft", "status=archived"]) assert.deepEqual((await list(query)).data, [], query);
    assert.equal((await list(`category=${side.id}&status=published`)).data.length, 1);
    for (const query of ["status[$ne]=draft", "page=0", "limit=1000", "sort=name"]) assert.equal((await list(query)).status, 422, query);
    const [row] = (await list("")).data;
    assert.deepEqual([row.image, row.priceRange, row.variants.length, row.categories.length], [photo.url, { minMinor: 49800, maxMinor: 89900 }, 2, 2]);
    const paged = await fetch(`${api.base}/admin/ingredients?limit=1&page=2`, { headers: { Cookie: [...admin.client.cookies].map((pair) => pair.join("=")).join("; ") } });
    assert.deepEqual((await paged.json()).meta, { page: 2, limit: 1, total: 2, totalPages: 2, hasNext: false, hasPrevious: true });
    assert.match(paged.headers.get("cache-control"), /no-store/);
  });

  const upload = async (client, body, { type = "image/png", name = "dish.png", csrf = true } = {}) => {
    const token = csrf ? (await client.request("/auth/csrf")).data.csrfToken : "";
    const response = await fetch(`${api.base}/admin/media?name=${encodeURIComponent(name)}&alt=A%20dish`, {
      method: "POST", body, headers: { "Content-Type": type, Origin: origin, "X-CSRF-Token": token, Cookie: [...client.cookies].map((pair) => pair.join("=")).join("; ") },
    });
    return { status: response.status, ...await response.json() };
  };

  await t.test("uploads are for admins, checked, and never pretended", async () => {
    const png = await picture().png().toBuffer();
    assert.equal((await upload(guest, png)).status, 401);
    assert.equal((await upload(customer, png)).status, 403);
    assert.equal((await upload(admin.client, png, { csrf: false })).error.code, "INVALID_CSRF");
    await refused(upload(admin.client, png, { type: "image/jpeg", name: "dish.jpg" }), 422, "INVALID_IMAGE");
    await refused(upload(admin.client, png, { type: "image/gif", name: "dish.gif" }), 415, "UNSUPPORTED_IMAGE");
    await refused(upload(admin.client, "<svg/>", { type: "text/html" }), 415, "UNSUPPORTED_IMAGE");
    await refused(upload(admin.client, Buffer.alloc(api.config.media.maxBytes + 1)), 413, "PAYLOAD_TOO_LARGE");
    media.failUpload = true;
    await refused(upload(admin.client, png), 502, "IMAGE_UPLOAD_FAILED");
    media.failUpload = false;
    assert.deepEqual([media.files.size, await MediaAsset.countDocuments()], [0, 0], "A failed upload leaves nothing behind.");

    const withoutService = await api.listen(api.config, { media: null });
    const settings = await fetch(`${withoutService}/admin/media/settings`, { headers: { Cookie: [...admin.client.cookies].map((pair) => pair.join("=")).join("; ") } });
    assert.deepEqual((await settings.json()).data.uploads, false);
  });

  await t.test("an uploaded picture belongs to a record, and is removed when nothing uses it", async () => {
    const send = async () => {
      const reply = await upload(admin.client, await picture().png().toBuffer());
      assert.equal(reply.status, 201, JSON.stringify(reply.error));
      return reply.data;
    };
    const [first, second] = [await send(), await send()];
    assert.deepEqual([first.width, first.height, first.format, first.alt], [400, 300, "webp", "A dish"]);
    assert.ok(!JSON.stringify(first).includes("publicId"));
    product = await admin.change("products", product, { photos: [{ assetId: first.id, alt: "Uploaded dish" }, photo] });
    assert.equal((await guest.request("/products/palak-paneer")).data.image, first.url);
    const used = await refused(admin.send("DELETE", `/media/${first.id}`), 409, "MEDIA_IN_USE");
    assert.deepEqual(used.details, [{ field: "product", message: "Palak Paneer" }]);
    product = await admin.change("products", product, { photos: [photo, { assetId: first.id, alt: "Uploaded dish" }] });
    assert.equal((await guest.request("/products/palak-paneer")).data.image, photo.url, "The first picture is the main one.");
    media.failRemoval = true;
    product = await admin.change("products", product, { photos: [photo] });
    assert.deepEqual([product.photos.length, media.files.size, (await MediaAsset.findById(first.id)).state], [1, 2, "removing"], "The save counts even when the clean-up has to wait.");
    media.failRemoval = false;
    await refused(admin.send("PATCH", `/products/${product.id}`, { photos: [{ assetId: first.id, alt: "Gone" }], version: product.version }), 422, "VALIDATION_ERROR", "body.photos");
    assert.equal((await admin.send("DELETE", `/media/${first.id}`)).status, 200);
    assert.equal((await admin.send("DELETE", `/media/${second.id}`)).status, 200);
    assert.deepEqual([media.files.size, await MediaAsset.countDocuments()], [0, 0]);
    await refused(admin.send("DELETE", `/media/${first.id}`), 404, "NOT_FOUND");
  });

  await t.test("unpublish, archive, and restore only move between allowed states", async () => {
    product = await admin.unpublish(product);
    assert.equal((await guest.request("/products/palak-paneer")).status, 404);
    product = await admin.publish(product);
    product = await admin.archive("products", product);
    await refused(admin.send("POST", `/products/${product.id}/publish`, { version: product.version }), 409, "PRODUCT_ARCHIVED");
    await refused(admin.send("PATCH", `/products/${product.id}`, { name: "Changed", version: product.version }), 409, "PRODUCT_ARCHIVED");
    assert.equal(await MealKit.countDocuments(), 1, "Nothing is deleted.");
    product = await admin.publish(await admin.unpublish(product));
  });

  await t.test("every change leaves an audit record without the values", async () => {
    const events = await AuditEvent.find().lean();
    const types = new Set(events.map(({ type }) => type));
    for (const type of [
      "CATEGORY_CREATED", "CATEGORY_UPDATED", "CATEGORY_ARCHIVED", "INGREDIENT_CREATED", "RECIPE_CREATED", "RECIPE_UPDATED", "RECIPE_ARCHIVED", "ADD_ON_CREATED", "ADD_ON_ARCHIVED",
      "PRODUCT_CREATED", "PRODUCT_UPDATED", "PRODUCT_PUBLISHED", "PRODUCT_UNPUBLISHED", "PRODUCT_ARCHIVED", "STOCK_RECEIVED", "MEDIA_UPLOADED", "MEDIA_REMOVED",
    ]) assert.ok(types.has(type), type);
    assert.ok(events.every(({ type, actor, resource, requestId }) => actor && resource && (requestId || type === "STOCK_RECEIVED")), "Only the test helper receives stock without a request.");
    const renamed = events.filter(({ type, resource }) => type === "CATEGORY_UPDATED" && String(resource) === quick.id);
    assert.deepEqual(renamed.map((event) => event.fields), [["name"], ["sortOrder"], ["status"]], "The save without a change was not recorded.");
    assert.ok(!JSON.stringify(events).includes("89900"));
  });

  await t.test("only reviewed purchases affect ratings, and orders keep what was bought", async () => {
    const order = await Order.create({
      user: customer.user.id, status: "delivered",
      address: { recipientName: "Test Buyer", phone: "+919000000000", line1: "Example Street", city: "Mumbai", state: "Maharashtra", postalCode: "400001" },
      items: [{
        mealKit: product.id, slug: product.slug, name: product.name, configurationSku: product.variants[0].id,
        recipeVersion: 1, servings: 2, quantity: 1, baseUnitAmountMinor: 49800, lineAmountMinor: 49800,
      }],
      pricing: { subtotalMinor: 49800, discountMinor: 0, taxMinor: 0, deliveryMinor: 0, totalMinor: 49800 },
    });
    const path = "/products/palak-paneer/reviews";
    const input = { orderNumber: order.orderNumber, orderItemId: String(order.items[0]._id), rating: 5, body: "Enjoyed the recipe." };
    assert.equal((await customer.post(path, { ...input, orderItemId: "d".repeat(24) })).status, 404);
    const accepted = await customer.post(path, input);
    assert.equal(accepted.status, 201, JSON.stringify(accepted.error));
    assert.equal((await customer.post(path, input)).status, 409);
    assert.deepEqual((await guest.request(path)).data, []);
    assert.equal((await admin.send("PATCH", `/reviews/${accepted.data.id}`, { status: "published" })).status, 200);
    assert.equal((await guest.request(path)).data[0].rating, 5);
    assert.deepEqual((await guest.request("/products?minRating=4&sort=rating")).data.map(({ slug, rating }) => [slug, rating]), [["palak-paneer", { average: 5, count: 1 }]]);
    product = await admin.get(`/products/${product.id}`);
    product = await admin.change("products", product, { name: "Renamed Kit" });
    await admin.archive("products", product);
    const history = (await customer.request(`/orders/${order.orderNumber}`)).data;
    assert.deepEqual([history.items[0].name, history.pricing.totalMinor], ["Palak Paneer", 49800]);
  });
});
