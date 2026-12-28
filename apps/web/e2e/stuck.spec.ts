import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "./base.ts";
import { FFMPEG } from "./ffmpeg.ts";
import { newProject, signUp } from "./helpers.ts";
import { ownServer } from "./own-server.ts";
import { media, upload } from "./setup.ts";

/** A server whose FFmpeg can be made to crash, or to wait, by putting a file beside it. */
async function shakyServer(name: string) {
  const folder = resolve(`node_modules/.e2e-stuck-${name}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const program = `${folder}/ffmpeg`;
  const real = existsSync(FFMPEG) ? resolve(FFMPEG) : FFMPEG;
  writeFileSync(
    program,
    `#!/bin/sh
[ -e "${folder}/crash" ] && kill -9 $$
[ "$1" = -version ] || while [ -e "${folder}/wait" ]; do sleep 0.1; done
exec "${real}" "$@"
`,
    { mode: 0o755 },
  );
  const data = `node_modules/.e2e-stuck-${name}/data`;
  return {
    ...(await ownServer(data, { FFMPEG_PATH: program })),
    begin: (what: "crash" | "wait") => writeFileSync(`${folder}/${what}`, ""),
    end: (what: "crash" | "wait") => rmSync(`${folder}/${what}`),
    lose: () => rmSync(program),
  };
}
const clip = () => media("clip.mp4", "testsrc2=s=320x180:r=30:d=1", "sine=440:d=1");
const READY = /^Add .*clip.mp4 to the timeline/;

test("a file that the server could not prepare says so, and can be tried again", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const server = await shakyServer("failed");
  try {
    const page = await browser.newPage({ baseURL: server.url });
    await signUp(page);
    await newProject(page);
    server.begin("crash");
    // The file is known to have failed before its job has ended: the server still cleans up.
    let asked = 0;
    await page.route(/\/jobs\?type=asset.ingest/, async (route) => {
      const response = await route.fetch();
      const jobs = await response.json();
      if (!asked++)
        Object.assign(jobs[0], { status: "running", canRetry: false, finishedAt: null });
      await route.fulfill({ response, json: jobs });
    });
    await upload(page, clip());
    // It has tried three times by then.
    const said = page.getByText("We could not process this file. Please try again.");
    await expect(said.first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Preparing", { exact: true })).toHaveCount(0);
    server.end("crash");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: READY })).toBeVisible({ timeout: 15_000 });

    // Another try could not help here, so it is not offered.
    const broken = media("broken.mp4", "testsrc2=s=320x180:r=30:d=1");
    writeFileSync(broken, "this is no film");
    await upload(page, broken);
    await expect(page.getByText(/not a video, picture, or sound file/).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Remove" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await page.close();
  } finally {
    await server.stop("SIGKILL");
  }
});

test("a server that stops answering is named, and the file comes once it is back", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const server = await shakyServer("silent");
  try {
    const page = await browser.newPage({ baseURL: server.url });
    await signUp(page);
    await newProject(page);
    server.begin("wait");
    await upload(page, clip());
    await expect(page.getByText("Preparing", { exact: true })).toBeVisible();
    server.send("SIGSTOP");
    await expect(page.getByText(/The server does not answer/).first()).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    server.send("SIGCONT");
    server.end("wait");
    await expect(page.getByRole("button", { name: READY })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/The server does not answer/)).toHaveCount(0);
    await page.close();
  } finally {
    await server.stop("SIGKILL");
  }
});

test("nobody waits for ever for a file that does not move, or for a server with a problem", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const server = await shakyServer("still");
  try {
    const page = await browser.newPage({ baseURL: server.url });
    await signUp(page);
    await newProject(page);
    server.begin("wait");
    await upload(page, clip());
    await expect(page.getByText("Preparing", { exact: true })).toBeVisible();
    // The server says that all is well, as one does that can no longer write to its database.
    await expect(page.getByText(/This takes longer than usual/).first()).toBeVisible({
      timeout: 40_000,
    });
    await expect(page.getByText("Preparing", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

    server.lose();
    await expect(page.getByText(/The server has a problem/).first()).toBeVisible({
      timeout: 25_000,
    });
    await page.close();
  } finally {
    await server.stop("SIGKILL");
  }
});
