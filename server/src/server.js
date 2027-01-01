import { loadConfig } from "./config/env.js";
import { startServer } from "./lifecycle.js";

try {
  const { stop } = await startServer(loadConfig({ production: process.argv.includes("--production") }));
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      stop(signal).then((finished) => { process.exitCode = finished ? 0 : 1; }, (error) => {
        console.error(`Shutdown failed (${error.name}).`);
        process.exitCode = 1;
      });
    });
  }
} catch (error) {
  console.error(error.code === "EADDRINUSE" ? "The API port is already in use." : error.message);
  process.exitCode = 1;
}
