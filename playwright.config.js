import { defineConfig } from "@playwright/test";
import { apiPort, appPort, origin, payApiPort, payAppPort, payOrigin } from "./tests/e2e/support/fixtures.js";

if (!process.env.FOODBOX_TEST_MONGODB_URI) {
  throw new Error("Set FOODBOX_TEST_MONGODB_URI to a disposable MongoDB replica set before running the browser tests.");
}

const outDir = "node_modules/.cache/e2e-dist";

export default defineConfig({
  testDir: "tests/e2e",
  // Generous limits: password hashing is slow on purpose, and a busy computer makes it slower.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 3,
  fullyParallel: true,
  reporter: "list",
  // Uses the installed Chrome, so no browser download is needed.
  use: { baseURL: origin, channel: "chrome", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1366, height: 850 } } },
    { name: "tablet", testMatch: /routes\.spec/, use: { viewport: { width: 768, height: 1024 } } },
    { name: "mobile", testMatch: /routes\.spec/, use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: [
    { command: "node tests/e2e/support/api-server.js", url: `http://127.0.0.1:${apiPort}/api/v1/health/ready`, timeout: 120_000 },
    {
      command: `npx vite build --logLevel error --outDir ${outDir} && npx vite preview --outDir ${outDir} --port ${appPort} --strictPort`,
      url: origin, timeout: 120_000, env: { FOODBOX_API_TARGET: `http://127.0.0.1:${apiPort}` },
    },
    // The same build again, in front of the API that has online payment on.
    {
      command: `npx vite preview --outDir ${outDir} --port ${payAppPort} --strictPort`,
      url: payOrigin, timeout: 120_000, env: { FOODBOX_API_TARGET: `http://127.0.0.1:${payApiPort}` },
    },
  ],
});
