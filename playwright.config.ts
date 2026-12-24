import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*.e2e.spec.ts",
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:3100",
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: {
    command: "npm run start -- --port 3100",
    url: "http://127.0.0.1:3100",
    timeout: 45000,
    reuseExistingServer: false,
  },
});
