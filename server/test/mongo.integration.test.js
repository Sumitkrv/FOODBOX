import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDatabase, disconnectDatabase, isDatabaseReady } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import * as models from "../src/models/index.js";
import { compareCatalogSeed, prepareCatalogSeed, writeCatalogSeed } from "../src/services/catalog-seed.js";

const mongoUri = process.env.FOODBOX_TEST_MONGODB_URI;

test("real MongoDB indexes, repeatable seeding, readiness, and catalog HTTP behavior", {
  skip: !mongoUri && "Set FOODBOX_TEST_MONGODB_URI to a disposable MongoDB instance.",
}, async (t) => {
  const database = `foodbox_test_${randomUUID().replaceAll("-", "")}`;
  const config = parseEnv({
    NODE_ENV: "test", LOG_LEVEL: "silent", MONGODB_URI: mongoUri, MONGODB_DB_NAME: database,
  });
  t.after(async () => {
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await disconnectDatabase();
    }
  });
  await connectDatabase(config);
  assert.equal(await isDatabaseReady(), true);

  for (const model of Object.values(models)) {
    await model.createIndexes();
  }
  const sessionIndexes = await models.Session.listIndexes();
  assert.ok(sessionIndexes.some(({ key, expireAfterSeconds }) => key.expiresAt === 1 && expireAfterSeconds === 0));

  const seed = () => prepareCatalogSeed({ publish: true }).then(writeCatalogSeed);
  const counts = (report, field) => Object.fromEntries(Object.entries(report).map(([name, value]) => [name, value[field]]));
  const everything = { categories: 8, ingredients: 41, addOns: 3, recipes: 9, products: 9 };
  const nothing = { categories: 0, ingredients: 0, addOns: 0, recipes: 0, products: 0 };
  assert.deepEqual(counts(await compareCatalogSeed(await prepareCatalogSeed()), "created"), everything);
  assert.equal(await models.MealKit.countDocuments(), 0, "A preview writes nothing.");
  assert.deepEqual(counts(await seed(), "created"), everything);
  await models.MealKit.updateOne({ slug: "family-feast" }, { $set: { name: "Edited Family Box" } });
  const edited = await models.MealKit.findOne({ slug: "family-feast" }).lean();
  assert.deepEqual(counts(await seed(), "created"), nothing);
  const persisted = await models.MealKit.findOne({ slug: "family-feast" }).lean();
  assert.equal(persisted.name, "Edited Family Box");
  assert.equal(persisted.updatedAt.getTime(), edited.updatedAt.getTime());
  assert.equal(persisted.configurations[0].priceMinor, 59900);

  const wishlist = { user: new mongoose.Types.ObjectId(), mealKit: persisted._id };
  await models.Wishlist.create(wishlist);
  await assert.rejects(models.Wishlist.create(wishlist), { code: 11000 });
  const guest = await models.Cart.create({ guestTokenDigest: "f".repeat(64) });
  await assert.rejects(models.Cart.create({ guestTokenDigest: "f".repeat(64) }), { code: 11000 });
  const loadedGuest = await models.Cart.findById(guest.id);
  loadedGuest.status = "abandoned";
  await loadedGuest.save();
  await models.Cart.create({ guestTokenDigest: "f".repeat(64) });

  const order = await models.Order.create({
    user: wishlist.user,
    address: {
      recipientName: "Test Customer", phone: "+919000000000", line1: "Example Street",
      city: "Mumbai", state: "Maharashtra", postalCode: "400001",
    },
    items: [{
      mealKit: persisted._id, slug: persisted.slug, name: persisted.name,
      configurationSku: "KIT-FAMILY-FEAST-4", recipeVersion: 1, servings: 4,
      quantity: 1, baseUnitAmountMinor: 59900, lineAmountMinor: 59900,
    }],
    pricing: { subtotalMinor: 59900, deliveryMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 59900 },
  });
  const filter = { _id: order._id };
  await assert.rejects(
    models.Order.updateOne(filter, { $set: { "pricing.totalMinor": 50000 } }),
    /snapshots are immutable/,
  );
  await assert.rejects(
    models.Order.bulkWrite([{ updateOne: { filter, update: { $set: { "items.0.name": "Changed after purchase" } } } }]),
    /snapshots are immutable/,
  );
  order.status = "confirmed";
  await order.save();
  const orderAfter = await models.Order.findById(order.id).lean();
  assert.equal(orderAfter.status, "confirmed");
  assert.equal(orderAfter.pricing.totalMinor, 59900);

  const server = createApp(config).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  async function request(path, status = 200) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`);
    assert.equal(response.status, status);
    return response.json();
  }

  const ready = await request("/health/ready");
  assert.equal(ready.data.database, "connected");
  assert.equal((await request("/categories")).data.length, 8);
  const page = await request("/products?limit=2");
  const next = await request("/products?limit=2&page=2");
  assert.deepEqual([page.data.length, page.meta.total, page.meta.totalPages, page.meta.hasNext], [2, 9, 5, true]);
  assert.equal(new Set([...page.data, ...next.data].map(({ slug }) => slug)).size, 4);
  assert.deepEqual((await request("/products?q=%5B")).data, []);
  const detail = await request("/products/family-feast");
  assert.equal(detail.data.currency, "INR");
  assert.ok(detail.data.variants[0].ingredients.length > 0);
  assert.equal(detail.data.addOns.find(({ id }) => id === "extra-roti").priceMinor, 3900);
  await request("/products/missing", 404);
  assert.deepEqual((await request("/plans")).data, []);

  await models.MealKit.updateOne({ slug: "family-feast" }, { $set: { status: "archived" } });
  await request("/products/family-feast", 404);
  assert.deepEqual((await request("/products?category=family")).data, []);
});
