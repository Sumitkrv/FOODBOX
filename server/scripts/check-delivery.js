import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { checkDelivery } from "../src/services/delivery-check.js";

// Reads only. Exit code 1 means that a slot or a checkout does not match its records.
try {
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME first.");
  await connectDatabase(config);
  const report = await checkDelivery();
  console.log(`Checked database "${config.mongoDbName}": ${report.slots} delivery slots, ${report.openCheckouts} open checkouts.`);
  for (const [title, count, list] of [["Differences", report.errorCount, report.errors], ["To look at", report.noticeCount, report.notices]]) {
    console.log(`${title}: ${count}`);
    for (const { code, reference, message } of list) console.log(`  ${code}${reference ? ` ${reference}` : ""}: ${message}`);
  }
  console.log("Nothing was changed.");
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.error(error.name === "Error" ? error.message : `Delivery check failed (${error.name}). Check the database configuration.`);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
