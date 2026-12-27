import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 28431);
const url = `http://localhost:${port}`;
/** Worker processes load this file too: only the first one makes the folder. */
process.env.E2E_DIR ??= mkdtempSync(join(tmpdir(), "picassio-e2e-"));

/** Runs the built app (`npm run build` first) with its own empty database. */
export default defineConfig({
  testDir: "e2e",
  outputDir: join(process.env.E2E_DIR, "results"),
  timeout: 45_000,
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { baseURL: url, viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: {
    command: "npx tsx --import ../web/e2e/stand-in-provider.ts src/main.ts",
    cwd: "../server",
    url: `${url}/api/health`,
    env: {
      PORT: String(port),
      APP_URL: url,
      DATA_DIR: join(process.env.E2E_DIR, "data"),
      DATABASE_URL: "",
      FAL_KEY: "stand-in",
      LOG_LEVEL: "warn",
    },
  },
});
