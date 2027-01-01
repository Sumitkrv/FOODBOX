import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { migrateInventory } from "../src/services/inventory-migration.js";

try {
  const { values: { apply = false } } = parseArgs({ options: { apply: { type: "boolean" } } });
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const report = await migrateInventory({ apply });
  console.log(`${apply ? "Changed" : "Preview of"} database "${config.mongoDbName}"`);
  console.log(`  Products with old kit counts ${apply ? "cleaned" : "to clean"}: ${report.products.length}`);
  for (const { slug, counts } of report.products) console.log(`    ${slug}: ${counts.map(({ sku, stockQuantity }) => `${sku} had ${stockQuantity}`).join(", ") || "no counts"}`);
  console.log(`  Open orders without reserved ingredients: ${report.openOrders}`);
  console.log(`  Active ingredients without a low-stock level: ${report.ingredientsWithoutThreshold}`);
  console.log(apply ? "\nThe old counts are kept in the collection \"legacystockcounts\"." : "\nNothing was written. Run again with --apply to make these changes.");
  console.log("Meal kits can be ordered only after the stock of their ingredients is received in Admin.");
} catch (error) {
  const known = error.name === "Error" || /^ERR_PARSE_ARGS/.test(error.code ?? "");
  console.error(known ? error.message : `Inventory migration failed (${error.name}). Check the database configuration.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
