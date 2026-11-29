import {defineConfig} from "@playwright/test";
import {origin} from "./tests/e2e/environment.js";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.js",
  workers: 1,
  fullyParallel: false,
  timeout: 45000,
  expect: {timeout: 10000},
  retries: 0,
  // Playwright clears its output directory at startup. Fullstack traces are siblings.
  outputDir: "test-results/e2e",
  use: {baseURL: origin, browserName: "chromium", serviceWorkers: "allow",
    viewport: {width: 1440, height: 1000}, trace: "retain-on-failure", screenshot: "only-on-failure"},
  webServer: {command: "node scripts/serve-e2e.js", url: origin, timeout: 120000, reuseExistingServer: false},
});
