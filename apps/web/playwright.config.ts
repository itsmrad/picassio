import { fileURLToPath } from "node:url";
import { defineConfig, type PlaywrightWorkerOptions } from "@playwright/test";
import { freePort, serverEnv } from "./e2e/server.ts";

// Every test process reads this file, and all must agree on the ports.
process.env.E2E_PORT ??= String(await freePort());
/** Stands in for Claude Code and Codex. */
const program = fileURLToPath(new URL("../server/test/fixtures/fake-program.mjs", import.meta.url));
const docker = fileURLToPath(new URL("../server/test/fake-docker.mjs", import.meta.url));
const env = serverEnv(process.env.E2E_PORT, "node_modules/.e2e");
process.env.SCRIPTED_PORT ??= String(await freePort());
const scripted = `http://localhost:${process.env.SCRIPTED_PORT}`;
/**
 * These need a language model, so they use a second server whose model follows a script. It sends no
 * email either, so the page shows the link of an invitation.
 */
const needsModel = /(chat|clips|links|moments|people|recreate|runs|styles)\.spec/;

/** E2E_BROWSER picks another browser: webkit or firefox. */
const browserName = (process.env.E2E_BROWSER ||
  "chromium") as PlaywrightWorkerOptions["browserName"];

/** The built app on the real server, with an embedded database that starts empty. */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  workers: 2,
  // Firefox itself now and then loses the press of a click right after a page opens: the page gets
  // the move and the release only. And with the sound device of CI it sometimes stops, with every
  // thread waiting. A second try is reported as flaky.
  retries: browserName === "firefox" ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  // No device: it would claim to be Windows, and then Command does nothing on a Mac.
  use: {
    baseURL: env.APP_URL,
    trace: "retain-on-failure",
    browserName,
    // Without a window Chromium is silent, but Firefox is not. The tests listen before this.
    ...(browserName === "firefox" && {
      launchOptions: { firefoxUserPrefs: { "media.volume_scale": "0.0" } },
    }),
  },
  projects: [
    { name: "app", testIgnore: needsModel, grepInvert: /@realtime/ },
    {
      name: "scripted",
      testMatch: needsModel,
      fullyParallel: true,
      use: { baseURL: scripted, viewport: { width: 1440, height: 900 } },
    },
    // Every test that presses play. They watch and listen in real time, so they run last, one by
    // one, and nothing disturbs them.
    {
      name: "realtime",
      grep: /@realtime/,
      workers: 1,
      // Still one by one. It lets CI split them by test, not by file.
      fullyParallel: true,
      dependencies: ["app", "scripted"],
    },
  ],
  // The second starts when the first is ready, so both serve the new build.
  webServer: [
    {
      command:
        "rm -rf node_modules/.e2e && npx vite build --logLevel warn && cd ../server && npx tsx --import ../web/e2e/stand-in-provider.ts --import ../web/e2e/stand-in-model.ts src/main.ts",
      url: `${env.APP_URL}/api/health`,
      timeout: 90_000,
      env: {
        ...{ ...env, FAL_KEY: "stand-in", ANTHROPIC_API_KEY: "stand-in" },
        ...{ LOCAL_AGENTS: "true", CLAUDE_PATH: program, CODEX_PATH: program },
        FILMS_DOCKER: docker,
      },
    },
    {
      command: "npx tsx e2e/scripted-server.ts",
      url: `${scripted}/api/health`,
      env: { PORT: process.env.SCRIPTED_PORT },
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
  ],
});
