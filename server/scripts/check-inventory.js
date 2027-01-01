import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { checkStock } from "../src/services/stock-check.js";

// Reads only. Exit code 1 means that a balance does not match its records.
try {
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const report = await checkStock();
  console.log(`Checked database "${config.mongoDbName}": ${report.batches} batches, ${report.movements} movements, ${report.openReservations} open reservations.`);
  for (const [title, count, list] of [["Differences", report.errorCount, report.errors], ["To look at", report.noticeCount, report.notices]]) {
    console.log(`${title}: ${count}`);
    for (const { code, reference, message } of list) console.log(`  ${code}${reference ? ` ${reference}` : ""}: ${message}`);
  }
  console.log(`Nothing was changed.${report.ok ? "" : " A difference means that the database was changed outside FOODBOX. Quarantine the batch and find the cause first."}`);
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.error(error.name === "Error" ? error.message : `Stock check failed (${error.name}). Check the database configuration.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
