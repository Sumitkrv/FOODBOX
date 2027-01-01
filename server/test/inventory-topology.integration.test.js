import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import { Address, CheckoutSession, DeliverySlot, Ingredient, StockBatch, StockMovement } from "../src/models/index.js";
import { changeAddress } from "../src/services/addresses.js";
import { prepareCheckout } from "../src/services/checkout.js";
import { receiveStock } from "../src/services/stock-batches.js";
import { testAddress } from "../test-support/delivery.js";
import { inDays } from "../test-support/stock.js";

const mongoUri = process.env.FOODBOX_TEST_STANDALONE_MONGODB_URI;

test("a database without transactions refuses stock changes, addresses, and checkouts, and saves nothing", {
  skip: !mongoUri && "Set FOODBOX_TEST_STANDALONE_MONGODB_URI to a disposable MongoDB server that is not a replica set.",
}, async (t) => {
  const database = `foodbox_topology_test_${randomUUID().replaceAll("-", "")}`;
  t.after(async () => {
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });
  const settings = { NODE_ENV: "test", MONGODB_URI: mongoUri, MONGODB_DB_NAME: database };
  // The store itself does not even start: sign-in needs transactions as well.
  await assert.rejects(connectDatabase(parseEnv({ ...settings, AUTH_SECRET: randomBytes(32).toString("base64url"), APP_ORIGIN: "https://store.example.test" })), { code: "AUTH_REPLICA_SET_REQUIRED" });
  await disconnectDatabase();
  // A script connects without the sign-in settings, so each stock change has its own protection.
  await connectDatabase(parseEnv(settings));
  assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, undefined, "This server is a replica set, so the test would prove nothing.");
  await Promise.all([Ingredient, StockBatch, StockMovement].map((model) => model.createIndexes()));
  const rice = await Ingredient.create({ slug: "rice", name: "Rice", baseUnit: "g" });
  await assert.rejects(
    receiveStock({ key: randomUUID(), ingredientId: rice.id, quantity: 5, unit: "kg", expiresOn: inDays(9) }, { actor: new mongoose.Types.ObjectId() }),
    { status: 503, code: "TRANSACTIONS_UNAVAILABLE" },
  );
  assert.deepEqual([await StockBatch.countDocuments(), await StockMovement.countDocuments()], [0, 0]);
  const user = String(new mongoose.Types.ObjectId()), id = String(new mongoose.Types.ObjectId()), unavailable = { status: 503, code: "TRANSACTIONS_UNAVAILABLE" };
  await assert.rejects(changeAddress(user, { input: testAddress() }), unavailable);
  await assert.rejects(prepareCheckout(user, { addressId: id, slotId: id, version: 0, fingerprint: "a".repeat(64) }, randomUUID(), parseEnv({ ...settings, CHECKOUT_TAX_MODE: "inclusive", ORDER_COD_ENABLED: "true" })), unavailable);
  assert.deepEqual(await Promise.all([Address, CheckoutSession, DeliverySlot].map((model) => model.countDocuments())), [0, 0, 0]);
});
