import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { Types } from "mongoose";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { errorStatus } from "../src/docs/errors.js";
import { buildOpenApi } from "../src/docs/openapi.js";
import { operations } from "../src/docs/operations.js";
import { validate } from "../src/middleware/validate.js";
import { AddOn, Category, Ingredient, MealKit, Recipe, User } from "../src/models/index.js";
import { userProfile } from "../src/services/auth-accounts.js";
import { assertSeedAllowed, prepareCatalogSeed } from "../src/services/catalog-seed.js";
import { toBaseQuantity } from "../src/utils/units.js";
import { productListQuery } from "../src/validators/catalog.js";
import { addressCreate as address } from "../src/validators/delivery.js";
import { login } from "../src/validators/auth.js";

const origin = "https://app.example.test";
const settings = { NODE_ENV: "test", LOG_LEVEL: "silent", AUTH_SECRET: Buffer.alloc(32, 7).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "1000" };

async function runApi(t, options = {}, dependencies = {}) {
  const server = createApp({ ...parseEnv({ ...settings, ...options.env }), ...options.config }, dependencies).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return (path, init) => fetch(`http://127.0.0.1:${server.address().port}${path}`, init);
}

test("health reports the real database state without private details", async (t) => {
  let up = true;
  const request = await runApi(t, {}, { databaseReady: async () => up });
  const healthy = await (await request("/api/v1/health")).json();
  assert.deepEqual(Object.keys(healthy).sort(), ["data", "message", "requestId", "success"]);
  assert.deepEqual(healthy.data, { status: "ok", database: "connected" });
  assert.equal((await request("/api/v1/health/ready")).status, 200);
  up = false;
  const degraded = await request("/api/v1/health");
  assert.equal(degraded.status, 200);
  assert.deepEqual((await degraded.json()).data, { status: "degraded", database: "unavailable" });
  assert.equal((await request("/api/v1/health/ready")).status, 503);
  assert.equal((await request("/api/v1/health/live")).status, 200);
});

test("every response has its own request ID", async (t) => {
  const request = await runApi(t);
  const ids = await Promise.all(Array.from({ length: 20 }, async () => (await request("/api/v1/health/live")).headers.get("x-request-id")));
  assert.equal(new Set(ids).size, 20);
});

test("unsupported methods and body formats are refused clearly", async (t) => {
  const request = await runApi(t);
  const wrongMethod = await request("/api/v1/categories", { method: "DELETE" });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD");
  assert.equal((await wrongMethod.json()).error.code, "METHOD_NOT_ALLOWED");
  for (const [type, body] of [["text/plain", "{}"], ["application/x-www-form-urlencoded", "email=a"]]) {
    const response = await request("/api/v1/auth/login", { method: "POST", headers: { Origin: origin, "Content-Type": type }, body });
    assert.equal(response.status, 415);
    assert.equal((await response.json()).error.code, "UNSUPPORTED_MEDIA_TYPE");
  }
  const empty = await request("/api/v1/auth/logout", { method: "POST", headers: { Origin: origin } });
  assert.notEqual(empty.status, 415, "A request without a body has no format to refuse.");
});

test("API documentation is served in development and absent in production", async (t) => {
  const development = await runApi(t);
  const page = await development("/api/docs/");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /swagger-ui/);
  assert.equal((await (await development("/api/openapi.json")).json()).openapi, "3.1.0");
  const production = await runApi(t, { config: { environment: "production" } });
  assert.equal((await production("/api/docs/")).status, 404);
  assert.equal((await production("/api/openapi.json")).status, 404);
});

test("the API reference lists exactly the routes that exist", () => {
  const app = createApp(parseEnv(settings));
  const registered = [];
  (function walk(stack) {
    for (const { route, handle } of stack) {
      if (route) {
        for (const path of [route.path].flat()) for (const method of Object.keys(route.methods)) registered.push(`${method} ${path === "/" ? "" : path}`);
      } else if (handle.stack) walk(handle.stack);
    }
  })(app.router.stack);
  const undocumented = registered.filter((entry) => entry !== "get /openapi.json");
  for (const { method, path } of operations) {
    // Express keeps only the part of the path that each router declares, so match the longest ending.
    const index = undocumented.reduce((best, entry, position) => {
      const [verb, ending] = entry.split(" ");
      return verb === method && path.endsWith(ending) && (best < 0 || ending.length > undocumented[best].split(" ")[1].length) ? position : best;
    }, -1);
    assert.ok(index >= 0, `${method} ${path} is documented but not registered`);
    undocumented.splice(index, 1);
  }
  assert.deepEqual(undocumented, []);
});

test("the API reference has valid links, unique operation IDs, and every error code in use", () => {
  const document = buildOpenApi();
  const text = JSON.stringify(document);
  for (const [, section, name] of text.matchAll(/"#\/components\/(\w+)\/(\w+)"/g)) assert.ok(document.components[section][name], name);
  const ids = Object.values(document.paths).flatMap((methods) => Object.values(methods).map(({ operationId }) => operationId));
  assert.equal(new Set(ids).size, operations.length);
  const sources = readdirSync(new URL("../src", import.meta.url), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.parentPath.endsWith("docs")).map((entry) => readFileSync(`${entry.parentPath}/${entry.name}`, "utf8")).join("\n");
  const used = new Map([...sources.matchAll(/(?:AppError\(|: \[)(\d{3}), "([A-Z_]+)"/g)].map(([, status, code]) => [code, Number(status)]));
  assert.deepEqual(Object.fromEntries([...used].sort()), Object.fromEntries(Object.entries(errorStatus).sort()));
});

test("logs hide credentials and personal details", () => {
  const lines = [];
  const logger = createLogger({ logLevel: "info", environment: "production" }, { write: (line) => lines.push(line) });
  const secret = "do-not-log-me";
  logger.info({
    password: secret, user: { email: secret, phone: secret, passwordHash: secret },
    req: { headers: { authorization: secret, cookie: secret, "x-csrf-token": secret, "set-cookie": secret } }, requestId: "visible",
  }, "Check");
  logger.error({ err: Object.assign(new Error(`mongodb://user:${secret}@host`), { code: 18 }) }, "Failure");
  assert.ok(!lines.join("").includes(secret), lines.join(""));
  assert.equal(JSON.parse(lines[0]).requestId, "visible");
  assert.deepEqual(JSON.parse(lines[1]).err, { type: "Error", code: 18 });
});

test("validation returns typed values and reports every invalid field", () => {
  const run = (source, schema, value) => {
    const res = { locals: {} };
    let failure;
    validate(source, schema)({ [source]: value }, res, (error) => { failure = error; });
    return { value: res.locals[source], failure };
  };
  assert.deepEqual(run("body", login, { email: "  Buyer@Example.TEST ", password: "x" }).value, { email: "buyer@example.test", password: "x", remember: false });
  assert.equal(run("query", productListQuery, { limit: "5" }).value.limit, 5);
  const fields = (result) => result.failure.details.map(({ field }) => field);
  assert.deepEqual(fields(run("body", login, { email: "not-an-email" })), ["body.email", "body.password"]);
  assert.ok(fields(run("body", address, {})).includes("body.postalCode"));
  for (const query of [{ limit: "0" }, { limit: "49" }, { limit: "abc" }, { sort: "password" }, { $where: "1" }, { diet: "keto" }, { diet: ["egg", "keto"] }]) {
    assert.equal(run("query", productListQuery, query).failure.status, 422, JSON.stringify(query));
  }
  assert.equal(run("params", z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/) }), { id: "123" }).failure.code, "VALIDATION_ERROR");
});

test("quantities convert to base units and reject unusable amounts", () => {
  assert.deepEqual(toBaseQuantity(1.25, "kg"), { amount: 1250, unit: "g" });
  assert.deepEqual(toBaseQuantity(0.1, "l"), { amount: 100, unit: "ml" });
  assert.deepEqual(toBaseQuantity(2, "pc"), { amount: 2, unit: "pc" });
  for (const [amount, unit] of [[0, "g"], [-1, "g"], [Number.NaN, "g"], [1, "cup"], [1, "constructor"]]) {
    assert.throws(() => toBaseQuantity(amount, unit), RangeError);
  }
});

test("users have three roles, a safe default, and private fields that never serialize", async () => {
  const fields = { name: "Test Person", email: " Person@Example.TEST ", passwordHash: "hash-value" };
  const user = new User(fields);
  await user.validate();
  assert.equal(user.role, "CUSTOMER");
  assert.equal(user.email, "person@example.test");
  assert.ok(!JSON.stringify(user).includes("hash-value"));
  assert.ok(!("sessionVersion" in JSON.parse(JSON.stringify(user))));
  const agent = new User({ ...fields, role: "DELIVERY_AGENT" });
  await agent.validate();
  assert.equal(userProfile(agent).role, "DELIVERY_AGENT");
  await assert.rejects(new User({ ...fields, role: "SUPERUSER" }).validate(), /role/);
  await assert.rejects(new User({ ...fields, status: "active" }).validate(), /status/);
  await assert.rejects(new User({ ...fields, email: "nope" }).validate(), /email/);
  await assert.rejects(new User({}).validate(), /name.*email|email.*name/s);
});

test("ingredients keep matching units, and hold no stock balance", async () => {
  const paneer = new Ingredient({ slug: "paneer", name: "Paneer", baseUnit: "g" });
  await paneer.validate();
  assert.equal(paneer.displayUnit, "g");
  assert.equal(paneer.allergenReviewedAt, undefined);
  await new Ingredient({ slug: "rice", name: "Rice", baseUnit: "g", displayUnit: "kg" }).validate();
  await assert.rejects(new Ingredient({ slug: "oil", name: "Oil", baseUnit: "ml", displayUnit: "kg" }).validate(), /measure the same thing/);
  await assert.rejects(new Ingredient({ slug: "rice", name: "Rice", baseUnit: "kg" }).validate(), /baseUnit/);
  assert.throws(() => new Ingredient({ slug: "rice", name: "Rice", baseUnit: "g", stockQuantity: 5 }), { name: "StrictModeError" });
});

test("add-ons and categories validate prices, quantities, and references", async () => {
  const offer = { slug: "extra-paneer", name: "Extra Paneer", priceMinor: 7900 };
  const addOn = new AddOn({ ...offer, ingredients: [{ ingredient: new Types.ObjectId(), amount: 100, unit: "g" }] });
  await addOn.validate();
  assert.equal(addOn.maxPerKit, 1);
  for (const [change, field] of [[{ priceMinor: -1 }, /priceMinor/], [{ priceMinor: 79.5 }, /safe integer/], [{ maxPerKit: 0 }, /maxPerKit/],
    [{ ingredients: [{ ingredient: new Types.ObjectId(), amount: 0, unit: "g" }] }, /amount/], [{ ingredients: [{ ingredient: "bad", amount: 1, unit: "g" }] }, /ingredient/]]) {
    await assert.rejects(new AddOn({ ...offer, ...change }).validate(), field);
  }
  await assert.rejects(new AddOn({ ...offer, minQuantity: 3, maxPerKit: 2 }).validate(), /at least the smallest/);
  await assert.rejects(new Category({ slug: "Not A Slug", name: "x" }).validate(), /slug/);
  await assert.rejects(new Category({ slug: "x", name: "x", description: "a".repeat(501) }).validate(), /description/);
});

test("recipes and products reject invalid values and contradicting claims", async () => {
  const { recipeDocs, kitDocs } = await prepareCatalogSeed();
  const cases = [
    [Recipe, recipeDocs[0], [["difficulty", "expert"], ["shelfLifeDays", 0], ["prepMinutes", -5], ["servings", 0], ["ingredients.0.amount", 0], ["ingredients.0.unit", "cup"],
      ["ingredients", []], ["steps", []], ["nutrition.proteinG", -1], ["allergenCodes", ["nuts"]], ["allergenCodes", ["milk", "milk"]], ["dietaryTags", ["vegan"]]]],
    [MealKit, kitDocs[0], [["configurations.0.servings", 0], ["configurations.0.priceMinor", -100], ["configurations.0.priceMinor", 10.5], ["configurations.0.compareAtMinor", 100],
      ["configurations.1.label", "1 serving"], ["configurations.1.sku", kitDocs[0].configurations[0].sku], ["photos", [{ url: "javascript:alert(1)" }]], ["addOns.0.variants", ["NO-SUCH-SIZE"]]]],
  ];
  for (const [Model, source, invalid] of cases) {
    for (const [path, value] of invalid) {
      const copy = new Model(source.toObject());
      copy.set(path, value);
      await assert.rejects(copy.validate(), { name: "ValidationError" }, `${path} accepted ${JSON.stringify(value)}`);
    }
  }
  const vegan = new Recipe({ ...recipeDocs[0].toObject(), dietType: "vegetarian", dietaryTags: ["vegan"], allergenCodes: ["milk"] });
  await assert.rejects(vegan.validate(), /contradicts the listed allergens/);
});

test("seed data links its records without inventing details", async () => {
  const { ingredientDocs, addOnDocs, recipeDocs, kitDocs, notes } = await prepareCatalogSeed();
  const ids = new Set(ingredientDocs.map(({ id }) => id));
  assert.equal(new Set(ingredientDocs.map(({ slug }) => slug)).size, ingredientDocs.length);
  assert.ok(ingredientDocs.every((item) => !item.allergenReviewedAt && !item.allergenCodes.length && !item.storageInstructions));
  for (const [index, kit] of kitDocs.entries()) {
    const recipe = recipeDocs[index];
    assert.ok(recipe.ingredients.every(({ ingredient }) => ids.has(String(ingredient))), kit.slug);
    assert.equal(String(kit.recipe), recipe.id);
    assert.deepEqual(kit.addOns.map(({ addOn }) => String(addOn)), addOnDocs.map(({ id }) => id));
    assert.deepEqual([recipe.dietType, recipe.allergenReviewedAt, recipe.difficulty, kit.status], ["unspecified", undefined, undefined, "draft"]);
  }
  assert.ok(notes.some(({ slug, message }) => slug === "family-feast" && message.includes("900 kcal/person")));
  const unknown = (kit) => notes.find(({ slug, message }) => slug === kit && message.startsWith("Not in the source")).message;
  assert.doesNotMatch(unknown("palak-paneer"), /Nutrition/, "The report does not call known values missing.");
  assert.match(unknown("family-feast"), /Nutrition/);
});

test("seeding is refused in production and for production-looking databases", () => {
  assertSeedAllowed({ environment: "development", mongoDbName: "foodbox_dev" });
  assert.throws(() => assertSeedAllowed({ environment: "production", mongoDbName: "foodbox" }), /disabled in production/);
  assert.throws(() => assertSeedAllowed({ environment: "development", mongoDbName: "foodbox_prod" }), /looks like a production/);
});
