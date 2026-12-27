import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  timeout: 95000,
  workers: 1,
  expect: { timeout: 40000 },
  use: {
    actionTimeout: 12000,
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 1440, height: 1020 },
  },
  webServer: {
    command: "node scripts/serve.mjs",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: true,
  },
  projects: [
    {
      name: "chrome",
      use: {
        browserName: "chromium",
        channel: process.env.CI ? undefined : "chrome",
      },
    },
    { name: "firefox", use: { browserName: "firefox" } },
  ],
});
