import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  reporter: "list",
  timeout: 30000,
  outputDir: "test-results",
  use: {
    baseURL: "http://127.0.0.1:4180",
    channel: "msedge",
    headless: true,
    viewport: { width: 390, height: 844 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run preview",
    url: "http://127.0.0.1:4180",
    reuseExistingServer: false,
    timeout: 30000,
  },
});
