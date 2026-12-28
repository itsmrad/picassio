import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, vi } from "vitest";
import { loadConfig } from "../src/env.ts";
import { memoryOf, openCamera } from "../src/scenes/browser.ts";
import { until } from "./helpers.ts";

/** The browser that films must reach nobody, and must be gone when it is stopped. */
vi.setConfig({ testTimeout: 60_000 });

// A machine that lets no program lock itself in, such as some that run tests, says so here.
const settings = (more: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: "test",
    SCENES_SANDBOX: process.env.SCENES_SANDBOX ?? "true",
    ...more,
  });
const never = new AbortController().signal;
const isThere = (group: number) =>
  execFileSync("ps", ["-eo", "pgid="]).toString().split("\n").map(Number).includes(group);

test("a page reaches nothing, neither this machine nor the one it runs on", async () => {
  const seen: string[] = [];
  const local = createServer((request, response) => {
    seen.push(request.url!);
    response.setHeader("access-control-allow-origin", "*").end("secret");
  });
  await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
  const { port } = local.address() as AddressInfo;
  const camera = await openCamera(settings(), never);
  try {
    const here = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
    const away = [...here, "http://169.254.169.254/latest/meta-data/", "https://example.com/"];
    const answers = await camera.tab.evaluate(
      `Promise.all(${JSON.stringify(away)}.flatMap((url) => [
        fetch(url, { mode: "no-cors" }).then(() => "fetched " + url, () => "no"),
        new Promise((done) => {
          const picture = new Image();
          picture.onload = () => done("drew " + url);
          picture.onerror = () => done("no");
          picture.src = url;
        }),
        new Promise((done) => {
          try {
            const socket = new WebSocket(url.replace("http", "ws"));
            socket.onopen = () => done("connected " + url);
            socket.onerror = () => done("no");
          } catch { done("no"); }
        }),
      ]))`,
    );
    expect(answers).toEqual(Array(away.length * 3).fill("no"));
    // A new page has none of the rules of the first, so only the browser itself holds it back.
    for (const url of away) {
      const other = await camera.tab.context().newPage();
      await expect(other.goto(url, { timeout: 5000 })).rejects.toThrow();
      await other.close();
    }
    const bare = await camera.tab.context().browser()!.newContext();
    for (const url of away) {
      const other = await bare.newPage();
      await expect(other.goto(url, { timeout: 5000 })).rejects.toThrow();
    }
    const file = "file:///etc/passwd";
    expect(await camera.tab.evaluate(`fetch("${file}").then(() => "read", () => "no")`)).toBe("no");
    await camera.tab.evaluate(`void (location.href = "${file}")`);
    await camera.tab.waitForTimeout(300);
    expect(camera.tab.url()).not.toContain("file:");
    expect(seen).toEqual([]);
  } finally {
    await camera.close();
    local.close();
  }
});

test("stopping ends the browser at once, with everything that it started", async () => {
  const stop = new AbortController();
  const camera = await openCamera(settings(), stop.signal);
  expect(await memoryOf(camera.pid)).toBeGreaterThan(50 * 1024 ** 2);
  const work = camera.tab.evaluate("new Promise(() => {})").catch(() => "ended");
  stop.abort(new Error("Stopped by the user"));
  expect(await work).toBe("ended");
  await until(async () => !isThere(camera.pid), 5000);
  await expect(camera.picture(0, 0)).rejects.toThrow("Stopped by the user");
  await camera.close();
});

test("a scene that takes too much memory ends, and says why", async () => {
  // The limit counts from here on: a browser that only opens may take more than that already.
  const limits = { ...settings(), SCENES_MEMORY_GB: 8 };
  const camera = await openCamera(limits, never);
  limits.SCENES_MEMORY_GB = 0.05;
  await until(async () => !isThere(camera.pid), 10_000);
  await expect(camera.picture(0, 0)).rejects.toThrow("needs more memory");
  await camera.close();
});

test("a server without Chromium says so in plain words", async () => {
  const without = settings({ SCENES_CHROMIUM: "/nowhere/chromium" });
  await expect(openCamera(without, never)).rejects.toThrow("it has no Chromium");
});
