import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { browser, needsMongo, startApi } from "../test-support/api.js";
import { catalogueApi, sampleCatalogue } from "../test-support/catalogue.js";

test("customer carts, guest previews, merging, and saved meal kits", needsMongo, async (t) => {
  const api = await startApi(t, "cart");
  const { models } = api;
  const admin = await catalogueApi(api);
  const { products, addOns, categories, ingredients, recipes } = await sampleCatalogue(admin);
  const palak = products["palak-paneer"], butter = products["paneer-butter-masala"], secret = products["secret-dal"];
  const [small, large] = palak.variants, butterSmall = butter.variants.find(({ servings }) => servings === 2);
  const roti = (quantity = 1) => ({ addOns: [{ addOnId: "extra-roti", quantity }] });
  const choice = (product, variant, fields = {}) => ({ productId: product.id, variantId: variant.id, quantity: 1, ...fields });
  const guest = browser(api.base);

  const ok = (reply, status = 200) => {
    assert.equal(reply.status, status, JSON.stringify(reply.error));
    return reply.data;
  };
  const failed = (reply, status, code) => assert.deepEqual([reply.status, reply.error?.code], [status, code]);
  const add = (client, body, key = randomUUID()) => client.send("POST", "/cart/items", body, { "Idempotency-Key": key });
  const merge = (client, items, key = randomUUID()) => client.send("POST", "/cart/merge", { items }, { "Idempotency-Key": key });
  const cart = async (client) => ok(await client.request("/cart"));
  const change = (client, line, body) => client.send("PATCH", `/cart/items/${line.id}`, body);
  async function person(name) {
    await api.account(`${name}@example.test`, { name });
    return api.login(`${name}@example.test`);
  }
  const lineOf = (view, sku) => view.items.find((line) => line.sku === sku);

  await t.test("a new cart is empty, and every line is priced by the API", async () => {
    const buyer = await person("pricing");
    const empty = await cart(buyer);
    assert.deepEqual([empty.version, empty.items, empty.pricing, empty.canCheckout], [0, [], { currency: "INR", subtotalMinor: 0, discountMinor: 0, totalMinor: 0 }, false]);
    const view = ok(await add(buyer, choice(palak, small, roti())));
    const [line] = view.items;
    assert.deepEqual([line.unitAmountMinor, line.baseUnitAmountMinor, line.addOns[0].unitAmountMinor, line.servings, line.state], [53_700, 49_800, 3900, 2, "VALID"]);
    assert.deepEqual([view.pricing.totalMinor, view.canCheckout], [53_700, true]);
    assert.equal(view.pricing.deliveryMinor, undefined, "The cart claims no delivery fee or tax.");
    const stored = await models.Cart.findOne({ user: buyer.user.id }).lean();
    assert.equal(JSON.stringify(stored).includes("pricing@example.test"), false);
    failed(await add(buyer, { ...choice(palak, small), unitAmountMinor: 1 }), 422, "VALIDATION_ERROR");
    failed(await buyer.send("POST", "/cart/items", choice(palak, small)), 422, "INVALID_IDEMPOTENCY_KEY");
    const page = ok(await guest.request("/products/palak-paneer"));
    ok(await add(buyer, choice(palak, small, { ...roti(), productRevision: page.revision })));
    failed(await add(buyer, choice(palak, small, { productRevision: "0".repeat(16) })), 409, "PRODUCT_CHANGED");
  });

  await t.test("adding refuses what cannot be ordered and never changes the choice", async () => {
    const buyer = await person("refused");
    failed(await add(buyer, choice(secret, secret.variants[0])), 404, "PRODUCT_NOT_FOUND");
    failed(await add(buyer, { productId: "a".repeat(24), variantId: small.id }), 404, "PRODUCT_NOT_FOUND");
    failed(await add(buyer, choice(palak, { id: "PALAK-9" })), 422, "INVALID_SELECTION");
    failed(await add(buyer, choice(palak, small, roti(5))), 422, "INVALID_SELECTION");
    failed(await add(buyer, choice(palak, small, { addOns: [{ addOnId: "raita", quantity: 1 }] })), 422, "INVALID_SELECTION");
    failed(await add(buyer, choice(palak, small, { addOns: [{ addOnId: "raita", quantity: 2 }] })), 409, "STOCK_UNKNOWN");
    failed(await add(buyer, choice(butter, butterSmall, { quantity: 2 })), 409, "STOCK_UNAVAILABLE");
    ok(await add(buyer, choice(palak, small, { quantity: 20 })));
    failed(await add(buyer, choice(palak, small, { quantity: 6 })), 422, "QUANTITY_LIMIT");
    assert.equal((await cart(buyer)).items[0].quantity, 20, "Nothing was cut to fit.");
  });

  await t.test("a repeated or simultaneous addition counts once per key", async () => {
    const buyer = await person("once"), key = randomUUID();
    const tabs = Array.from({ length: 5 }, () => browser(api.base, buyer.cookies));
    const replies = await Promise.all(tabs.map((tab) => add(tab, choice(palak, small), key)));
    assert.deepEqual(replies.map(({ status }) => status), Array(5).fill(200));
    assert.deepEqual((await cart(buyer)).items.map(({ quantity }) => quantity), [1]);
    failed(await add(buyer, choice(palak, large), key), 409, "IDEMPOTENCY_CONFLICT");
    const other = await person("once-other");
    ok(await add(other, choice(palak, large), key));
    assert.equal((await cart(other)).items[0].sku, large.id, "A key belongs to one customer.");
    await Promise.all(tabs.map((tab) => add(tab, choice(palak, small))));
    assert.deepEqual((await cart(buyer)).items.map(({ quantity }) => quantity), [6], "Different keys are different additions, and none gets lost.");
    assert.equal(await models.Cart.countDocuments({ user: buyer.user.id, status: "active" }), 1);
  });

  await t.test("editing a line keeps, joins, or refuses it without losing a choice", async () => {
    const buyer = await person("editing");
    ok(await add(buyer, choice(palak, small, { quantity: 2 })));
    let view = ok(await add(buyer, choice(palak, large, { ...roti(), quantity: 1 })));
    const [first, second] = view.items;
    view = ok(await change(buyer, second, { version: view.version, addOns: [{ addOnId: "extra-roti", quantity: 3 }] }));
    assert.deepEqual([lineOf(view, large.id).id, lineOf(view, large.id).unitAmountMinor], [second.id, 89_900 + 3 * 3900]);
    failed(await change(buyer, second, { version: view.version - 1, quantity: 4 }), 409, "CART_CHANGED");
    view = ok(await change(buyer, second, { version: view.version, variantId: small.id, addOns: [] }));
    assert.deepEqual(view.items.map(({ id, quantity }) => [id, quantity]), [[first.id, 3]], "The edited line joined the one that is the same.");
    view = ok(await add(buyer, choice(palak, large, { quantity: 24 })));
    failed(await change(buyer, lineOf(view, large.id), { version: view.version, variantId: small.id }), 422, "QUANTITY_LIMIT");
    failed(await change(buyer, first, { version: view.version, variantId: "PALAK-9" }), 422, "INVALID_SELECTION");
    failed(await change(buyer, first, { version: view.version, quantity: 26 }), 422, "VALIDATION_ERROR");
    assert.deepEqual((await cart(buyer)).items.map(({ sku, quantity }) => [sku, quantity]), [[small.id, 3], [large.id, 24]]);
    view = ok(await buyer.send("DELETE", `/cart/items/${first.id}`, { version: view.version }));
    failed(await buyer.send("DELETE", `/cart/items/${first.id}`, { version: view.version }), 404, "CART_LINE_NOT_FOUND");
    failed(await buyer.send("DELETE", "/cart", { version: view.version - 1 }), 409, "CART_CHANGED");
    assert.deepEqual(ok(await buyer.send("DELETE", "/cart", { version: view.version })).items, []);
  });

  await t.test("of two simultaneous edits of the same version, one asks to look again", async () => {
    const buyer = await person("conflict");
    const view = ok(await add(buyer, choice(palak, small)));
    const replies = await Promise.all([3, 7].map((quantity) => change(browser(api.base, buyer.cookies), view.items[0], { version: view.version, quantity })));
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409]);
    const winner = replies.find(({ status }) => status === 200).data.items[0].quantity;
    assert.equal((await cart(buyer)).items[0].quantity, winner);
  });

  await t.test("a new price or content waits for the customer, and stays visible until then", async () => {
    const buyer = await person("review");
    ok(await add(buyer, choice(palak, small, roti())));
    const record = await admin.change("add-ons", await admin.get(`/add-ons/${addOns.roti.id}`), { priceMinor: 4500 });
    let view = await cart(buyer), [line] = view.items;
    assert.deepEqual([line.state, line.previousUnitAmountMinor, line.unitAmountMinor, view.canCheckout], ["PRICE_CHANGED", 53_700, 54_300, false]);
    view = ok(await change(buyer, line, { version: view.version, quantity: 2 }));
    assert.equal(view.items[0].state, "PRICE_CHANGED", "Another quantity is not an agreement.");
    failed(await change(buyer, line, { version: view.version, accept: { unitAmountMinor: 53_700, revision: line.revision } }), 409, "CART_LINE_CHANGED");
    view = ok(await change(buyer, line, { version: view.version, accept: { unitAmountMinor: 54_300, revision: line.revision } }));
    assert.deepEqual([view.items[0].state, view.pricing.totalMinor, view.canCheckout], ["VALID", 108_600, true]);
    await admin.change("add-ons", record, { priceMinor: 3900 });
    assert.equal((await cart(buyer)).items[0].previousUnitAmountMinor, 54_300);

    const recipe = await admin.get(`/recipes/${recipes["palak-paneer"].id}`);
    const { ingredients: lines } = recipe;
    const editable = lines.map(({ ingredientId, amount, unit, scaling }) => ({ ingredientId, amount, unit, scaling }));
    const richer = await admin.change("recipes", recipe, { ingredients: [...editable, { ingredientId: ingredients.lemon.id, amount: 1, unit: "pc" }] });
    [line] = (await cart(buyer)).items;
    assert.deepEqual([line.state, line.issues.map(({ code }) => code)], ["REVIEW_REQUIRED", ["REVIEW_REQUIRED", "PRICE_CHANGED"]]);
    await admin.change("recipes", richer, { ingredients: editable });
  });

  await t.test("products, sizes, and extras that disappear keep their line but stop the checkout", async () => {
    const buyer = await person("vanished");
    ok(await add(buyer, choice(palak, large, roti())));
    ok(await add(buyer, choice(products["lemon-rice"], products["lemon-rice"].variants[0])));
    let page = await admin.get(`/products/${palak.id}`);
    const variants = page.variants.map(({ id, label, servings, priceMinor, enabled }) => ({ id, label, servings, priceMinor, enabled }));
    page = await admin.change("products", page, { variants: variants.map((variant) => ({ ...variant, enabled: variant.id !== large.id })) });
    let view = await cart(buyer), line = lineOf(view, large.id);
    assert.deepEqual([line.state, line.unitAmountMinor, line.lineAmountMinor, view.pricing.subtotalMinor, view.canCheckout], ["VARIANT_UNAVAILABLE", null, null, 8900, false]);
    page = await admin.change("products", page, { variants });
    const archived = await admin.archive("add-ons", await admin.get(`/add-ons/${addOns.roti.id}`));
    line = lineOf(await cart(buyer), large.id);
    assert.deepEqual([line.state, line.missingAddOns], ["ADD_ON_UNAVAILABLE", [{ code: "extra-roti", quantity: 1 }]], "The extra is not dropped in silence.");
    await admin.change("add-ons", archived, { state: "active" });
    page = await admin.unpublish(await admin.get(`/products/${palak.id}`));
    page = await admin.change("products", page, { name: "A secret new name" });
    view = await cart(buyer);
    line = lineOf(view, large.id);
    assert.deepEqual([line.state, line.kit], ["PRODUCT_UNAVAILABLE", { id: palak.id, name: "Palak Paneer Kit" }], "A draft shows nothing new.");
    assert.equal(JSON.stringify(view).includes("secret"), false);
    await admin.publish(await admin.change("products", page, { name: "Palak Paneer Kit" }));
    assert.equal(lineOf(await cart(buyer), large.id).state, "VALID", "The saved choice comes back.");
  });

  await t.test("the whole cart shares one stock, and a cart reserves none of it", async () => {
    const buyer = await person("stock");
    const before = await models.StockMovement.countDocuments();
    // The cashew is enough for one small butter masala. Another size of it needs the same paste.
    let view = ok(await add(buyer, choice(butter, butterSmall)));
    assert.deepEqual([view.items[0].maxQuantity, view.items[0].state], [1, "VALID"]);
    failed(await add(buyer, choice(butter, butterSmall, roti())), 409, "STOCK_UNAVAILABLE");
    await models.Cart.updateOne({ user: buyer.user.id }, { $push: { items: { mealKit: butter.id, configurationSku: butterSmall.id, addOns: [{ code: "extra-roti", quantity: 1 }], quantity: 1 } } });
    view = await cart(buyer);
    assert.deepEqual(view.items.map(({ state }) => state), ["INSUFFICIENT_STOCK", "INSUFFICIENT_STOCK"]);
    assert.ok(view.issues.some(({ code }) => code === "SHARED_INGREDIENTS"));
    assert.equal(/cashew|onHand|batch|reserved/i.test(JSON.stringify(view)), false, "Stock details stay private.");
    view = ok(await buyer.send("DELETE", `/cart/items/${view.items[1].id}`, { version: view.version }));
    assert.equal(view.canCheckout, true);
    assert.equal(await models.InventoryReservation.countDocuments(), 0);
    assert.equal(await models.StockMovement.countDocuments(), before);
  });

  const guestLine = (ref, product, variant, fields) => ({ ref, ...choice(product, variant, fields) });

  await t.test("a preview prices a browser cart and changes nothing", async () => {
    const counts = async () => Promise.all([models.Cart, models.CouponRedemption, models.InventoryReservation, models.Order, models.CartReceipt].map((model) => model.countDocuments()));
    const before = await counts();
    const view = ok(await guest.post("/cart/preview", { items: [
      guestLine("a", palak, small, { ...roti(), acceptedUnitMinor: 1 }), guestLine("b", palak, small, { quantity: 400 }), guestLine("c", palak, small, { addOns: [{ addOnId: "raita", quantity: 2 }] }),
      { ref: "d", productId: secret.id, variantId: secret.variants[0].id, quantity: 1 }, guestLine("e", palak, { id: "PALAK-9" }), guestLine("f", palak, small, { addOns: [{ addOnId: "extra-roti", quantity: 90 }] }),
    ] }));
    assert.deepEqual(view.items.map(({ id, state }) => [id, state]), [
      ["a", "PRICE_CHANGED"], ["b", "QUANTITY_LIMIT"], ["c", "UNKNOWN_AVAILABILITY"], ["d", "PRODUCT_UNAVAILABLE"], ["e", "VARIANT_UNAVAILABLE"], ["f", "ADD_ON_UNAVAILABLE"],
    ]);
    assert.equal(view.items[0].unitAmountMinor, 53_700, "The amount from the browser is only compared.");
    assert.equal(JSON.stringify(view).includes("Secret"), false);
    assert.equal(view.canCheckout, false);
    assert.deepEqual(await counts(), before);
    failed(await guest.request("/cart/preview", { method: "POST", body: { items: [guestLine("a", palak, small)] } }), 403, "INVALID_CSRF");
    failed(await guest.post("/cart/preview", { items: [] }), 422, "VALIDATION_ERROR");
    failed(await guest.post("/cart/preview", { items: Array.from({ length: 51 }, (_, index) => guestLine(`r${index}`, palak, small)) }), 422, "VALIDATION_ERROR");
    const huge = await guest.post("/cart/preview", { items: [guestLine("a", palak, small)], padding: "x".repeat(100_000) });
    failed(huge, 413, "PAYLOAD_TOO_LARGE");
  });

  await t.test("merging adds quantities once, keeps differences apart, and explains what stays behind", async () => {
    const buyer = await person("merging"), key = randomUUID();
    ok(await add(buyer, choice(palak, small, { ...roti(), quantity: 2 })));
    const items = [
      guestLine("same", palak, small, { ...roti(), acceptedUnitMinor: 53_700 }), guestLine("other-size", palak, large, { acceptedUnitMinor: 80_000 }),
      guestLine("too-many", palak, small, { quantity: 400 }), guestLine("raita", palak, small, { addOns: [{ addOnId: "raita", quantity: 2 }] }),
      { ref: "draft", productId: secret.id, variantId: secret.variants[0].id, quantity: 1 }, guestLine("masala", butter, butterSmall, { quantity: 2 }),
    ];
    const merged = ok(await merge(buyer, items, key));
    assert.deepEqual(merged.results.map(({ ref, result, code }) => [ref, result, code]), [
      ["same", "accepted", undefined], ["other-size", "changed", undefined], ["too-many", "rejected", "QUANTITY_LIMIT"], ["raita", "rejected", "UNKNOWN_AVAILABILITY"],
      ["draft", "rejected", "PRODUCT_UNAVAILABLE"], ["masala", "rejected", "INSUFFICIENT_STOCK"],
    ]);
    assert.deepEqual(merged.cart.items.map(({ sku, quantity, state }) => [sku, quantity, state]), [[small.id, 3, "VALID"], [large.id, 1, "PRICE_CHANGED"]]);
    assert.equal(merged.replayed, false);

    const again = await Promise.all(Array.from({ length: 4 }, () => merge(browser(api.base, buyer.cookies), items, key)));
    for (const reply of again) {
      assert.deepEqual([ok(reply).replayed, reply.data.results], [true, merged.results]);
      assert.equal(reply.data.cart.items[0].quantity, 3, "A replay never adds again.");
    }
    failed(await merge(buyer, items.slice(0, 1), key), 409, "IDEMPOTENCY_CONFLICT");
    failed(await add(buyer, choice(palak, small), key), 409, "IDEMPOTENCY_CONFLICT");
    const stranger = await person("merge-stranger");
    const theirs = ok(await merge(stranger, items.slice(0, 1), key));
    assert.deepEqual([theirs.replayed, theirs.cart.items[0].quantity], [false, 1], "Another customer's key opens nothing.");
    failed(await merge(guest, items, key), 401, "AUTH_REQUIRED");
    assert.equal(await models.CartReceipt.countDocuments({ key }), 2);
  });

  await t.test("simultaneous merges with one key into a cart that does not exist yet add once", async () => {
    const buyer = await person("merge-race"), key = randomUUID();
    const replies = await Promise.all(Array.from({ length: 4 }, () => merge(browser(api.base, buyer.cookies), [guestLine("a", palak, small, { quantity: 2 })], key)));
    assert.deepEqual(replies.map(({ status }) => status), Array(4).fill(200), JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(replies.filter(({ data }) => !data.replayed).length, 1);
    assert.equal((await cart(buyer)).items[0].quantity, 2);
  });

  await t.test("merged lines share the ingredients with what is in the cart", async () => {
    const buyer = await person("merge-stock");
    ok(await add(buyer, choice(butter, butterSmall)));
    const { results, cart: view } = ok(await merge(buyer, [guestLine("a", butter, butterSmall, roti()), guestLine("b", palak, small)]));
    assert.deepEqual(results.map(({ result, code }) => [result, code]), [["rejected", "INSUFFICIENT_STOCK"], ["accepted", undefined]]);
    assert.equal(view.canCheckout, true);
  });

  await t.test("a cart is one customer's on every device, and nobody else's", async () => {
    const phone = await person("devices"), laptop = await api.login("devices@example.test"), other = await person("stranger");
    const view = ok(await add(phone, choice(palak, small)));
    assert.equal((await cart(laptop)).items[0].id, view.items[0].id);
    assert.deepEqual((await cart(other)).items, []);
    const path = `/cart/items/${view.items[0].id}`;
    ok(await add(other, choice(products["lemon-rice"], products["lemon-rice"].variants[0])));
    const { version } = await cart(other);
    failed(await other.send("PATCH", path, { version, quantity: 9 }), 404, "CART_LINE_NOT_FOUND");
    failed(await other.send("DELETE", path, { version }), 404, "CART_LINE_NOT_FOUND");
    failed(await other.send("POST", `${path}/save`, { version }), 404, "CART_LINE_NOT_FOUND");
    ok(await phone.post("/auth/logout"));
    failed(await phone.request("/cart"), 401, "AUTH_REQUIRED");
    assert.equal((await cart(laptop)).items.length, 1, "Signing out keeps the cart in the account.");
  });

  await t.test("the wishlist is private, unique, paged, and hides drafts", async () => {
    const buyer = await person("wishes"), other = await person("wishes-other");
    const path = (product) => `/wishlist/items/${product.id}`;
    await Promise.all(Array.from({ length: 4 }, () => buyer.send("PUT", path(palak))));
    for (const slug of ["lemon-rice", "chicken-curry"]) ok(await buyer.send("PUT", path(products[slug])));
    failed(await buyer.send("PUT", path(secret)), 404, "KIT_NOT_FOUND");
    failed(await guest.send("PUT", path(palak)), 401, "AUTH_REQUIRED");
    const first = await buyer.request("/wishlist?limit=2");
    assert.deepEqual(first.data.map(({ slug }) => slug), ["chicken-curry", "lemon-rice"]);
    const reply = JSON.parse(first.body);
    assert.deepEqual([reply.meta.total, reply.meta.totalPages, reply.meta.hasNext], [3, 2, true]);
    assert.equal(ok(await buyer.request("/wishlist?limit=2&page=2"))[0].slug, "palak-paneer");
    failed(await buyer.request("/wishlist?limit=500"), 422, "VALIDATION_ERROR");
    assert.equal(ok(await buyer.request("/wishlist/ids")).productIds.length, 3);
    assert.deepEqual([ok(await other.request("/wishlist")), ok(await other.request("/wishlist/ids"))], [[], { productIds: [] }]);
    ok(await other.send("DELETE", path(palak)));
    assert.equal(ok(await buyer.request("/wishlist/ids")).productIds.length, 3, "Removing touches only one's own list.");
    failed(await other.send("POST", `${path(palak)}/move`, { variantId: small.id }), 404, "WISH_NOT_FOUND");

    const page = await admin.change("products", await admin.unpublish(await admin.get(`/products/${palak.id}`)), { name: "A secret new name" });
    const gone = ok(await buyer.request("/wishlist")).find(({ id }) => id === palak.id);
    assert.deepEqual([gone.name, gone.onMenu, gone.available, gone.variants, gone.image], ["Palak Paneer Kit", false, false, [], undefined]);
    failed(await buyer.send("POST", `${path(palak)}/move`, { variantId: small.id }), 404, "PRODUCT_NOT_FOUND");
    assert.equal(ok(await buyer.request("/wishlist/ids")).productIds.length, 3, "A failed move keeps the wish.");
    await admin.publish(await admin.change("products", page, { name: "Palak Paneer Kit" }));
    const moved = ok(await buyer.send("POST", `${path(palak)}/move`, { variantId: small.id, ...roti() }));
    assert.equal(moved.items[0].unitAmountMinor, 53_700);
    ok(await buyer.send("DELETE", path(palak)));
  });

  await t.test("saving for later keeps the choice and takes the line out in one step", async () => {
    const buyer = await person("later");
    let view = ok(await add(buyer, choice(palak, large, { ...roti(2), quantity: 3 })));
    failed(await buyer.send("POST", `/cart/items/${view.items[0].id}/save`, { version: view.version + 1 }), 409, "CART_CHANGED");
    view = ok(await buyer.send("POST", `/cart/items/${view.items[0].id}/save`, { version: view.version }));
    assert.deepEqual(view.items, []);
    const [{ selection }] = ok(await buyer.request("/wishlist"));
    assert.deepEqual(selection, { available: true, variantId: large.id, label: large.label, addOns: [{ addOnId: "extra-roti", name: "Extra Roti", quantity: 2 }] });
    const back = ok(await buyer.send("POST", `/wishlist/items/${palak.id}/move`, { variantId: selection.variantId, addOns: selection.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })) }));
    assert.equal(back.items[0].unitAmountMinor, 97_700);
  });
  assert.ok(categories.paneer);
});
