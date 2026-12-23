import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/setup.ts",
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  expect: { timeout: 4_000 },
  use: { actionTimeout: 4_000, baseURL: "http://localhost:1430", viewport: { width: 1680, height: 1000 }, channel: "chrome", trace: "off" },
  webServer: { command: "vite", url: "http://localhost:1430", env: { BLUEPRINT_BRIDGE: "1" }, reuseExistingServer: false },
});
