import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { assertSeedAllowed } from "../src/services/catalog-seed.js";
import { sampleArea, seedDelivery } from "../src/services/delivery-seed.js";

try {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" }, "address-for": { type: "string" } } });
  const dryRun = values["dry-run"] === true;
  const config = loadConfig();
  assertSeedAllowed(config);
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before seeding.");
  await connectDatabase(config);
  const report = await seedDelivery({ horizonDays: config.delivery.horizonDays, customerEmail: values["address-for"], dryRun });
  console.log(`${dryRun ? "Preview for" : "Test delivery area in"} database "${config.mongoDbName}"`);
  console.log(`  Area "${sampleArea.name}" with the PIN codes ${sampleArea.postalCodes.join(" and ")}: ${report.area}`);
  if (report.area === "archived") console.log("  Somebody archived it, so nothing was added.");
  else console.log(dryRun ? `  Windows there now: ${report.existing}` : `  Windows: ${report.created} added, ${report.existing} already there and unchanged`);
  if (report.address !== "none") console.log(`  Test address of the customer: ${report.address}`);
  console.log("  The area, its fee, and its windows are made up. They say nothing about where FOODBOX delivers.");
  if (dryRun) console.log("\nNothing was written.");
} catch (error) {
  const known = !/^Mongo/.test(error.name);
  console.error(known ? error.message : `Delivery seed failed (${error.name}). Check database access.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
