import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, expect, it, vi } from "vitest";
import { loadConfig } from "../src/env.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { examine } from "../src/smart/look.ts";
import { Models } from "../src/smart/models.ts";
import { lookKeys, samePictureAs } from "../src/smart/stored.ts";

const folder = () => mkdtempSync(join(tmpdir(), "picassio-models-"));
const config = loadConfig({ DATA_DIR: folder() });
const { signal: never } = new AbortController();
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Never answers, like a connection that hangs, but can be given up. */
const hanging = (_: unknown, { signal }: { signal: AbortSignal }) =>
  new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason));
  });

it("sends nothing to anyone when a model is loaded", async () => {
  await new Models(config).path("faces");
  // Usage data waits in a file in the cache folder before the runtime sends it, seconds later.
  const cache = folder();
  const models = JSON.stringify(fileURLToPath(new URL("../src/smart/models.ts", import.meta.url)));
  const code = `
    globalThis.fetch = (url) => { throw new Error("Asked for " + url); };
    const { Models } = await import(${models});
    await new Models({ MODELS_DIR: process.env.MODELS }).session("faces");
    console.log("loaded");
    process.exit(0);`;
  const { ORT_DISABLE_TELEMETRY: _, ...inherited } = process.env;
  const env = { ...inherited, MODELS: config.MODELS_DIR, XDG_CACHE_HOME: cache };
  const args = ["--import", "tsx", "--input-type=module", "-e", code];
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, args, { env, cwd });
  expect(stdout.trim()).toBe("loaded");
  expect(readdirSync(cache)).toEqual([]);
}, 60_000);

it("says that a model could not be downloaded, not that FFmpeg failed", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
  const services = { ffmpeg: new Ffmpeg(config), models: new Models({ MODELS_DIR: folder() }) };
  const looking = examine(services, "any.mp4", 0, 1000, never);
  await expect(looking).rejects.toThrow("could not be downloaded");
});

it("stops waiting for a hanging download when the edit is cancelled, and gives it up later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", vi.fn(hanging));
  const models = new Models({ MODELS_DIR: folder() });
  const controller = new AbortController();
  const cancelled = models.session("faces", controller.signal);
  const other = models.session("faces", never);
  const failed = expect(other).rejects.toThrow("could not be downloaded");
  controller.abort("cancelled");
  await expect(cancelled).rejects.toBe("cancelled");
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await vi.advanceTimersByTimeAsync(30_000);
  await failed;
});

it("knows what is stored about a picture, which has no length", () => {
  // Also what older versions stored, which has to go with the picture.
  const all = [5, 4, 3, 2, 1].map((version) => `assets/a/look${version}-0`);
  expect(lookKeys({ id: "a", durationMs: null })).toEqual(all);
  expect(lookKeys({ id: "a", durationMs: 60_001 })).toHaveLength(10);
});

it("keeps what was seen in a cut-out with the cut-out, and in a cleaned copy with the original", () => {
  const copy = { id: "b", durationMs: 1000, source: "edited" as const };
  const cutOut = { ...copy, generation: { from: "a", how: "cut-out-1" } };
  const clean = { ...copy, generation: { from: "a", how: "clean-voice-3" } };
  expect(samePictureAs(cutOut)).toBeNull();
  expect(lookKeys(cutOut)[0]).toBe("assets/b/look5-0");
  expect(samePictureAs(clean)).toBe("a");
  expect(lookKeys(clean)).toEqual([]);
});
