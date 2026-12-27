import { createServer } from "node:net";
import { defineConfig, devices } from "@playwright/test";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

// Every test process reads this file, and all must agree on the port.
process.env.E2E_PORT ??= String(await freePort());
const url = `http://localhost:${process.env.E2E_PORT}`;
const data = "node_modules/.e2e";

/** The built app on the real server, with an embedded database that starts empty. */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { baseURL: url, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: {
    command: `rm -rf ${data} && npx vite build --logLevel warn && cd ../server && npx tsx src/main.ts`,
    url: `${url}/api/health`,
    timeout: 90_000,
    env: {
      PORT: process.env.E2E_PORT,
      APP_URL: url,
      DATA_DIR: `../web/${data}`,
      DATABASE_URL: "",
      S3_BUCKET: "",
      LOG_LEVEL: "warn",
    },
  },
});
