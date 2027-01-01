import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { assertSeedAllowed, compareCatalogSeed, prepareCatalogSeed, writeCatalogSeed } from "../src/services/catalog-seed.js";

const labels = { categories: "Categories", ingredients: "Ingredients", addOns: "Add-ons", recipes: "Recipes", products: "Meal kits" };

try {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" }, "publish-demo": { type: "boolean" } } });
  const dryRun = values["dry-run"] === true, publish = values["publish-demo"] === true;
  const config = loadConfig();
  assertSeedAllowed(config);
  const seed = await prepareCatalogSeed({ publish });
  if (!config.mongoUri && !dryRun) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before seeding.");
  if (config.mongoUri) {
    await connectDatabase(config);
    const report = dryRun ? await compareCatalogSeed(seed) : await writeCatalogSeed(seed);
    console.log(`${dryRun ? "Preview for" : "Demo catalogue in"} database "${config.mongoDbName}"`);
    for (const [name, { created, existing }] of Object.entries(report)) {
      console.log(`  ${labels[name]}: ${created} ${dryRun ? "to add" : "added"}, ${existing} already there and unchanged`);
    }
  } else {
    console.log("No database is configured, so only the demo records themselves were checked.");
  }
  console.log(`  Drafts: ${seed.kitDocs.filter(({ status }) => status === "draft").length} of ${seed.kitDocs.length} demo kits`);
  console.log(`\nInformation the demo data does not have\n${seed.notes.map(({ slug, message }) => `  ${slug}: ${message}`).join("\n")}`);
  if (dryRun) console.log("\nNothing was written.");
} catch (error) {
  const databaseError = error.name.startsWith("Mongo");
  console.error(databaseError ? `Catalog seed failed (${error.name}). Check database access and catalog constraints.` : error.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
