// Builds a small, complete catalogue through the admin API. Names and facts are made up for the tests.
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { AppError } from "../src/utils/app-error.js";
import { browser } from "./api.js";
import { receive } from "./stock.js";

export const picture = (options = {}) => sharp({ create: { width: 400, height: 300, channels: 3, background: "orange", ...options } });

/** A stand-in for the image service. It keeps files in memory and can be told to fail. */
export function memoryMedia() {
  const files = new Map();
  return {
    name: "cloudinary", files, failUpload: false, failRemoval: false,
    async upload(buffer, publicId) {
      if (this.failUpload) throw new AppError(502, "IMAGE_UPLOAD_FAILED", "The image service could not complete the upload. Try again.");
      files.set(publicId, buffer);
      return { url: `https://res.cloudinary.com/example/image/upload/${publicId}.webp` };
    },
    async remove(publicId) {
      if (this.failRemoval) throw new Error("Image service outage");
      files.delete(publicId);
    },
  };
}

export async function catalogueApi(api, base = api.base) {
  await api.account("catalogue-admin@example.test", { role: "ADMIN", name: "Catalogue Admin" });
  const client = browser(base);
  assert.equal((await client.post("/auth/login", { email: "catalogue-admin@example.test", password: "correct horse battery staple" })).status, 200);
  const expect = (reply, status, path) => {
    assert.equal(reply.status, status, `${path} ${JSON.stringify(reply.error)}`);
    return reply.data;
  };
  const { data: { user } } = await client.request("/auth/me");
  const admin = {
    client, user,
    /** Receives a batch of an ingredient. */
    receive: (record, quantity, options) => receive(record.id, quantity, { actor: user.id, ...options }),
    get: async (path) => expect(await client.request(`/admin${path}`), 200, path),
    create: async (kind, body) => expect(await client.post(`/admin/${kind}`, body), 201, kind),
    change: async (kind, record, body) => expect(await client.send("PATCH", `/admin/${kind}/${record.id}`, { ...body, version: record.version }), 200, kind),
    archive: async (kind, record) => expect(await client.send("DELETE", `/admin/${kind}/${record.id}`, { version: record.version }), 200, kind),
    publish: async (record) => expect(await client.post(`/admin/products/${record.id}/publish`, { version: record.version }), 200, "publish"),
    unpublish: async (record) => expect(await client.post(`/admin/products/${record.id}/unpublish`, { version: record.version }), 200, "unpublish"),
    // For replies that should fail.
    send: (method, path, body) => client.send(method, `/admin${path}`, body),
  };
  return admin;
}

export const photo = { url: "/palak-paneer.jpg", alt: "The finished dish" };

export async function sampleCatalogue(admin) {
  const categories = {}, ingredients = {}, products = {}, recipes = {};
  for (const [index, [slug, name]] of [["paneer", "Paneer Kits"], ["curry", "Curry Kits"], ["quick", "Quick Meals"], ["rice", "Rice Bowls"]].entries()) {
    categories[slug] = await admin.create("categories", { slug, name, sortOrder: index * 10, state: "active" });
  }
  for (const [slug, name, baseUnit, allergenCodes = []] of [
    ["paneer", "Paneer cubes", "g", ["milk"]], ["spinach", "Spinach puree", "g"], ["cashew", "Cashew paste", "g", ["tree-nuts"]],
    ["chicken", "Chicken", "g"], ["egg", "Eggs", "pc", ["egg"]], ["rice", "Basmati rice", "g"], ["lemon", "Lemon", "pc"], ["onion", "Onion", "pc"],
  ]) {
    ingredients[slug] = await admin.create("ingredients", { slug, name, baseUnit, allergenCodes, allergensReviewed: true });
  }
  const roti = await admin.create("add-ons", { slug: "extra-roti", name: "Extra Roti", priceMinor: 3900, maxPerKit: 4, nutrition: { energyKcal: 110 }, allergenCodes: ["gluten"], allergensReviewed: true, ingredients: [{ ingredientId: ingredients.rice.id, amount: 30, unit: "g" }] });
  // Nobody entered what is in the raita, so its stock is unknown.
  const raita = await admin.create("add-ons", { slug: "raita", name: "Raita", priceMinor: 2500, minQuantity: 2, maxPerKit: 4 });
  const line = (slug, amount, unit = ingredients[slug].baseUnit) => ({ ingredientId: ingredients[slug].id, amount, unit });
  const rows = [
    { slug: "palak-paneer", name: "Palak Paneer Kit", in: ["paneer"], sizes: [[2, 49800], [4, 89900]], featured: true, sortOrder: 20,
      recipe: { cookMinutes: 20, spiceLevel: 2, difficulty: "easy", dietType: "vegetarian", dietaryTags: ["high-protein"], nutrition: { energyKcal: 320, proteinG: 18 }, ingredients: [line("spinach", 300), line("paneer", 200), line("onion", 1)], allergensReviewed: true } },
    { slug: "paneer-butter-masala", name: "Paneer Butter Masala", in: ["paneer", "curry"], sizes: [[4, 99900], [2, 103900]], sortOrder: 10,
      recipe: { cookMinutes: 35, spiceLevel: 3, difficulty: "medium", dietType: "vegetarian", ingredients: [line("paneer", 250), line("cashew", 50)], allergensReviewed: true } },
    { slug: "chicken-curry", name: "Chicken Curry", in: ["curry"], sizes: [[1, 19900], [4, 69900]], sortOrder: 30,
      recipe: { cookMinutes: 50, spiceLevel: 4, difficulty: "hard", dietType: "non-vegetarian", ingredients: [line("chicken", 500), line("onion", 2)], allergensReviewed: true } },
    { slug: "egg-bhurji", name: "Egg Bhurji", in: ["quick"], sizes: [[1, 9900]], sortOrder: 40,
      recipe: { cookMinutes: 12, spiceLevel: 3, difficulty: "easy", dietType: "egg", ingredients: [line("egg", 3), line("paneer", 50)], allergensReviewed: false } },
    { slug: "lemon-rice", name: "Lemon Rice", in: ["rice", "quick"], sizes: [[1, 8900], [2, 15900]], sortOrder: 50,
      recipe: { cookMinutes: 15, spiceLevel: 1, difficulty: "easy", dietType: "vegetarian", dietaryTags: ["vegan"], ingredients: [line("rice", 180), line("lemon", 1)], allergensReviewed: true } },
    { slug: "secret-dal", name: "Secret Dal", in: ["curry"], sizes: [[2, 29900]], draft: true,
      recipe: { cookMinutes: 25, spiceLevel: 2, ingredients: [line("onion", 1)] } },
  ];
  for (const { slug, name, in: groups, sizes, recipe, draft, ...fields } of rows) {
    recipes[slug] = await admin.create("recipes", { slug, name: `${name} recipe`, servings: 2, steps: [{ text: "Cook everything until done.", minutes: 10 }], ...recipe });
    const product = await admin.create("products", {
      slug, name, description: `${name}, ready to cook at home.`, categoryIds: groups.map((group) => categories[group].id), recipeId: recipes[slug].id, photos: [photo],
      variants: sizes.map(([servings, priceMinor]) => ({ label: `For ${servings}`, servings, priceMinor, enabled: true })), addOns: [{ addOnId: roti.id }, { addOnId: raita.id }], ...fields,
    });
    products[slug] = draft ? product : await admin.publish(product);
    await wait(2); // Keeps "newest" in a known order.
  }
  // Plenty of everything, but too little cashew for the large butter masala: it needs 100 g, the small one 50 g.
  for (const [slug, record] of Object.entries(ingredients)) await admin.receive(record, slug === "cashew" ? 75 : 20_000);
  return { categories, ingredients, recipes, products, addOns: { roti, raita } };
}
