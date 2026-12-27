import { defineConfig, devices } from "@playwright/test";
import { freePort, serverEnv } from "./e2e/server.ts";

// Every test process reads this file, and all must agree on the port.
process.env.E2E_PORT ??= String(await freePort());
const env = serverEnv(process.env.E2E_PORT, "node_modules/.e2e");

/** The built app on the real server, with an embedded database that starts empty. */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { baseURL: env.APP_URL, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: {
    command:
      "rm -rf node_modules/.e2e && npx vite build --logLevel warn && cd ../server && npx tsx --import ../web/e2e/stand-in-provider.ts src/main.ts",
    url: `${env.APP_URL}/api/health`,
    timeout: 90_000,
    env: { ...env, FAL_KEY: "stand-in" },
  },
});
