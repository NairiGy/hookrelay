import { defineConfig } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_TEST_PORT ?? 3100);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("PLAYWRIGHT_TEST_PORT must be a valid port");
const origin = "http://127.0.0.1:" + port;

export default defineConfig({
  testMatch: "**/*.e2e.spec.ts",
  timeout: 45000,
  use: {
    baseURL: origin,
    channel: process.env.PLAYWRIGHT_CHANNEL,
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port " + port,
    url: origin,
    timeout: 45000,
    reuseExistingServer: false,
  },
});
