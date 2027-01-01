import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { assertSeedAllowed } from "../src/services/catalog-seed.js";
import { seedInventory } from "../src/services/inventory-seed.js";

try {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" } } });
  const dryRun = values["dry-run"] === true;
  const config = loadConfig();
  assertSeedAllowed(config);
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before seeding.");
  await connectDatabase(config);
  const { created, existing } = await seedInventory({ dryRun });
  console.log(`${dryRun ? "Preview for" : "Sample stock in"} database "${config.mongoDbName}"`);
  console.log(`  Sample batches: ${created} ${dryRun ? "to add" : "added"}, ${existing} already there and unchanged`);
  console.log("  Supplier, quantities, and expiry dates are made up and labelled as sample data.");
  if (dryRun) console.log("\nNothing was written.");
} catch (error) {
  console.error(/^Mongo/.test(error.name) ? `Inventory seed failed (${error.name}). Check database access.` : error.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
