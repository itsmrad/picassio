import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { newProject, signUp } from "./helpers.ts";
import { freePort, serverEnv } from "./server.ts";

const data = "node_modules/.e2e-restart";
let port: number;
let server: ChildProcess;

/** Its own server, so that stopping it does not disturb the other tests. */
async function start() {
  server = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: "../server",
    stdio: "inherit",
    env: { ...process.env, ...serverEnv(port, data) },
  });
  const up = () =>
    fetch(`http://localhost:${port}/api/health`).then(
      (r) => r.ok,
      () => false,
    );
  await expect.poll(up, { timeout: 20_000 }).toBe(true);
}
async function stop() {
  if (server.exitCode !== null || server.signalCode) return;
  const gone = once(server, "exit");
  server.kill();
  await gone;
}

test("an open project catches up after the server restarts", async ({ browser }) => {
  test.setTimeout(60_000);
  await rm(data, { recursive: true, force: true });
  port = await freePort();
  await start();
  try {
    const page = await browser.newPage({ baseURL: `http://localhost:${port}` });
    await signUp(page);
    await newProject(page);
    const name = page.getByLabel("Project name");
    await stop();

    await name.fill("Lost");
    await name.press("Enter");
    await expect(page.getByText("Can't reach the server").first()).toBeVisible();
    await expect(name).toHaveValue("Untitled project");

    await start();
    // Saved before the page has connected again, so the page must ask for what it missed.
    const id = page.url().split("/").pop();
    const renamed = await page.request.patch(`/api/projects/${id}`, { data: { name: "Found" } });
    expect(renamed.status(), await renamed.text()).toBe(200);
    await expect(name).toHaveValue("Found", { timeout: 15_000 });
    await page.close();
  } finally {
    await stop();
  }
});
