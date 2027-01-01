import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { loadConfig } from "../src/config/env.js";
import { createLogger } from "../src/config/logger.js";
import { provisionStaff, staffRoles } from "../src/services/account-provisioning.js";
import { createPasswords } from "../src/services/passwords.js";
import { createSecurityEvents } from "../src/services/security-events.js";
import { AppError } from "../src/utils/app-error.js";
import { createPrompt } from "../src/utils/terminal-prompt.js";

let prompt;
try {
  const { values } = parseArgs({ options: { role: { type: "string" }, email: { type: "string" }, name: { type: "string" } } });
  if (!staffRoles.includes(values.role)) throw new Error(`Add --role followed by ${staffRoles.join(" or ")}.`);
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal. The password is typed by hand and is never read from a file or setting.");
  const config = loadConfig();
  if (!config.mongoUri) throw new Error("Set MONGODB_URI and MONGODB_DB_NAME before creating a staff account.");

  prompt = createPrompt();
  const hosts = config.mongoUri.replace(/^[^/]+\/\/(?:[^@/]*@)?/, "").split(/[/?]/)[0];
  console.log(`This creates a new ${values.role} account.\nEnvironment: ${config.environment}\nDatabase: ${config.mongoDbName} on ${hosts}`);
  if (await prompt.ask("Type the database name to continue") !== config.mongoDbName) throw new Error("The name did not match. Nothing was changed.");
  const name = values.name ?? await prompt.ask("Full name");
  const email = values.email ?? await prompt.ask("Email");
  const password = await prompt.askSecret("Password (at least 8 characters)");
  if (password !== await prompt.askSecret("Repeat the password")) throw new Error("The passwords did not match. Nothing was changed.");

  await connectDatabase(config);
  const logger = createLogger({ ...config, logLevel: "error" });
  await provisionStaff({ role: values.role, name, email, password }, {
    passwords: createPasswords(config, { logger }), record: createSecurityEvents(config, logger),
  });
  console.log("The account was created. It can sign in now.");
} catch (error) {
  const expected = error.name === "Error" || error instanceof AppError || error.code?.startsWith?.("ERR_PARSE_ARGS");
  console.error(expected ? error.message : `The account could not be created (${error.name}). Check the database and settings.`);
  process.exitCode = 1;
} finally {
  prompt?.close();
  await disconnectDatabase();
}
