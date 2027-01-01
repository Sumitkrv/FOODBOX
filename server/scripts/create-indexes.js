import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import * as models from "../src/models/index.js";

try {
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before creating indexes.");
  await connectDatabase(config);
  for (const model of Object.values(models)) {
    await model.createIndexes();
    console.log(`Indexes ensured for ${model.modelName}.`);
  }
} catch (error) {
  const message = error.name === "Error" && /^(Set MONGODB_URI|Invalid environment configuration\.)/.test(error.message)
    ? error.message
    : `Index creation failed (${error.name}). Check the target database, permissions, and existing records.`;
  console.error(message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
