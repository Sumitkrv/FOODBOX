import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { migrateDelivery } from "../src/services/delivery-migration.js";

try {
  const { values: { apply = false } } = parseArgs({ options: { apply: { type: "boolean" } } });
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const report = await migrateDelivery({ apply });
  console.log(`${apply ? "Changed" : "Preview of"} database "${config.mongoDbName}"`);
  console.log(`  Delivery slots ${apply ? "converted" : "to convert"}: ${report.slots}, of which ${report.upcoming} are still ahead`);
  console.log(`  Bookings that stay: ${report.bookings}`);
  console.log(`  Delivery areas for them: ${report.areas.length}`);
  for (const { name, postalCodes, existed } of report.areas) console.log(`    ${name} (${postalCodes.length} PIN codes)${existed ? ", already there" : ""}`);
  for (const { label, startsAt } of report.duplicates) console.log(`  Not offered any more, because the same window exists twice: ${label} on ${startsAt.toISOString()}`);
  console.log(apply ? "\nThe original slots are kept in the collection \"legacydeliveryslots\"." : "\nNothing was written. Run again with --apply to make these changes.");
  if (report.areas.length) console.log("New areas are inactive. Check the PIN codes, fee, and days in Admin, and activate them there.");
} catch (error) {
  const known = error.name === "Error" || /^ERR_PARSE_ARGS/.test(error.code ?? "");
  console.error(known ? error.message : `Delivery migration failed (${error.name}). Check the database configuration.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
