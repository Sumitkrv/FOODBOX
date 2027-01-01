import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { migrateCatalog } from "../src/services/catalog-migration.js";

const list = (title, entries) => {
  if (entries.length) console.log(`\n${title}\n${entries.map((entry) => `  ${entry.slug ? `${entry.slug}: ${entry.message}` : entry}`).join("\n")}`);
};

try {
  const { values: { apply = false } } = parseArgs({ options: { apply: { type: "boolean" } } });
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const report = await migrateCatalog({ apply });
  console.log(`${apply ? "Changed" : "Preview of"} database "${config.mongoDbName}"`);
  console.log(`  Kits ${apply ? "converted" : "to convert"}: ${report.converted.length}`);
  console.log(`  New records: ${report.created.recipes.length} recipes, ${report.created.ingredients.length} ingredients, ${report.created.addOns.length} add-ons`);
  console.log(`  Categories ${apply ? "updated" : "to update"}: ${report.categories}`);
  console.log(`  Current products ${apply ? "refreshed" : "to refresh"}: ${report.refreshed}`);
  if (apply) console.log(`  Old indexes removed: ${report.droppedIndexes.length}`);
  list("New add-ons", report.created.addOns);
  list("Please check", report.notes);
  list("Not converted", report.failed);
  if (!apply) console.log("\nNothing was written. Run again with --apply to make these changes.");
  else if (report.converted.length) console.log("\nThe old records are kept in the collection \"legacycatalogrecords\".");
  if (report.failed.length) process.exitCode = 1;
} catch (error) {
  const known = error.name === "Error" || /^ERR_PARSE_ARGS/.test(error.code ?? "");
  console.error(known ? error.message : `Catalogue migration failed (${error.name}). Check the database configuration and the catalogue records.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
