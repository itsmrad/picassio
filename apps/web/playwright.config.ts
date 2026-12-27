import { defineConfig } from "@playwright/test";

const port = Number(process.env.WEB_PORT ?? 24173);

export default defineConfig({
  testDir: "test/browser",
  testMatch: "*.spec.ts",
  timeout: 40_000,
  workers: 3,
  fullyParallel: true,
  reporter: "list",
  outputDir: "../../test-results",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1440, height: 900 },
    channel: "chromium",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "tsx test/browser/serve.ts",
    url: `http://localhost:${port}`,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
    gracefulShutdown: { signal: "SIGTERM", timeout: 3000 },
    env: { WEB_PORT: String(port) },
  },
});
