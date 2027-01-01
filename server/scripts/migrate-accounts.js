import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { migrateAccounts } from "../src/services/account-migration.js";

try {
  const apply = process.argv.includes("--apply");
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before updating accounts.");
  await connectDatabase(config);
  console.log(`${apply ? "Updated" : "Preview for"} database ${config.mongoDbName}:`);
  for (const { label, count } of await migrateAccounts({ apply })) console.log(`- ${label}: ${count}`);
  if (!apply) console.log("Nothing was changed. Add --apply to update these accounts.");
} catch (error) {
  console.error(error.name === "Error" ? error.message : `The accounts could not be updated (${error.name}). Check the database and settings.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
