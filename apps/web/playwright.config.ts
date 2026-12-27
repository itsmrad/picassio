import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 23817);

/** `npm run e2e --workspace @picassio/web`. Builds nothing: run `npm run build` first. */
export default defineConfig({
  testDir: "e2e",
  timeout: 20_000,
  fullyParallel: true,
  workers: 3,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "tsx e2e/chat-server.ts",
    env: { PORT: String(port) },
    url: `http://localhost:${port}/api/health`,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
