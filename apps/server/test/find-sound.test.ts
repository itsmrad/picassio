import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isSourced, type TrackRole } from "@picassio/core";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { thoseThatFit } from "../src/agent/free-sound.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import type { StockItem } from "../src/stock/sources.ts";
import { testServer, until, VOICE } from "./helpers.ts";

const SECONDS = 24;
const TUNE = `aevalsrc='0.3*sin(2*PI*(220+110*mod(floor(2*t),4))*t)*exp(-4*mod(t,0.5))':d=${SECONDS}`;
/** Many files begin with a pause. */
const PAUSE = 3;
const LATE = TUNE.replace("0.3*", `gte(t,${PAUSE})*0.3*`);
const NOISE = `anoisesrc=c=pink:a=0.3:d=${SECONDS}`;

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
const files: Record<string, Buffer> = {};
/** What the free source has, or the answer it gives instead. */
let found: object[] = [];
let refusal: (() => Response) | undefined;

/** The free source is played here, with real sound behind it. Everything after it is real. */
beforeAll(async () => {
  server = await testServer();
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
  const { config, ffmpeg, stock } = server.services;
  for (const [name, source] of [
    ["tune", TUNE],
    ["noise", NOISE],
    ["late", LATE],
  ] as const) {
    const path = join(config.DATA_DIR, `${name}.mp3`);
    await ffmpeg.run(["-f", "lavfi", "-i", source, path]);
    files[name] = await readFile(path);
  }
  vi.stubGlobal("fetch", async (input: string | URL) => {
    if (refusal) return refusal();
    const id = new URL(String(input)).pathname.match(/audio\/(.+)\/$/)?.[1];
    const one = found.find((f) => (f as { id: string }).id === id);
    return Response.json(id ? one : { page_count: 1, results: found });
  });
  stock.fetch = async (input) => {
    const [name] = new URL(String(input)).pathname.slice(1).split(".");
    return new Response(new Uint8Array(files[name!]!), {
      headers: { "content-type": "audio/mpeg" },
    });
  };
}, 60_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await server.close();
});
let people = 0;
beforeEach(async () => {
  refusal = undefined;
  // A person has only a few searches a day.
  ownerId = (await server.signUp(`ana${people++}`)).userId;
});

const recording = (sound: "tune" | "noise" | "late", license: "cc0" | "by" = "cc0") => ({
  ...{ id: crypto.randomUUID(), title: `A ${sound}`, creator: "Asha", license, thumbnail: null },
  license_version: license === "cc0" ? "1.0" : "4.0",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
  foreign_landing_url: "https://sounds.example.org/one",
  url: `https://files.example.org/${sound}.mp3`,
  ...{ filetype: "mp3", duration: SECONDS * 1000 },
});

async function video() {
  const { assets, config, ffmpeg, projects } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Tea");
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const use = async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return (await tool.run(session, tool.input.parse(input))).text;
  };
  const path = join(config.DATA_DIR, `${projectId}.mp4`);
  const picture = ["-f", "lavfi", "-i", "color=s=320x180:r=10:d=10"];
  await ffmpeg.run([...picture, "-f", "lavfi", "-i", `aevalsrc='${VOICE}':d=10:s=48000`, path]);
  const { id } = await assets.create({
    ...{ ownerId, projectId, kind: "video", name: "talk.mp4", mime: "video/mp4" },
    ...{ status: "uploading", source: "upload" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).files.proxy, 30_000);
  await session.reloadFiles();
  await use("add_media", { file: "talk.mp4", how: "end" });
  const clips = (role: TrackRole) =>
    session.doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips.filter(isSourced));
  return { session, use, clips };
}

test("music from the internet lies under the video, ends with it, and is easy to swap", async () => {
  const { use, clips } = await video();
  found = [recording("tune", "by")];
  const said = await use("find_sound", { words: "slow warm piano", kind: "music" });
  expect(said).toContain('"A tune" by Asha, CC BY 4.0');
  const [first] = clips("music");
  expect(clips("music")).toHaveLength(1);
  expect(first!.startMs).toBe(0);
  expect(first!.durationMs).toBe(10_000);
  expect(first!.fadeOutMs).toBeGreaterThan(1000);
  expect(first!.gainDb).toBeLessThan(0);

  found = [recording("tune"), ...found];
  const again = await use("find_sound", {
    ...{ words: "slow warm guitar", kind: "music", replace: first!.id },
  });
  expect(again).not.toContain("credit");
  expect(clips("music")).toHaveLength(1);
  expect(clips("music")[0]!.assetId).not.toBe(first!.assetId);
}, 60_000);

test("a film does not begin with the pause that a file begins with", async () => {
  const { use, clips } = await video();
  found = [recording("late")];
  await use("find_sound", { words: "bright banjo", kind: "music" });
  const [music] = clips("music");
  expect(music!.startMs).toBe(0);
  expect(music!.inMs).toBeGreaterThan(PAUSE * 1000 - 50);
  expect(music!.inMs).toBeLessThan(PAUSE * 1000 + 2500);
}, 60_000);

test("noise is never taken for music", async () => {
  const { session, use, clips } = await video();
  found = [recording("noise"), recording("noise")];
  await expect(use("find_sound", { words: "calm piano", kind: "music" })).rejects.toThrow(
    "silence is better",
  );
  expect(clips("music")).toHaveLength(0);
  expect(session.library.map((a) => a.name)).toEqual(["talk.mp4"]);

  // Rain is noise, and wanted.
  await use("find_sound", { words: "rain window", kind: "place", at: 2, seconds: 4 });
  expect(clips("sfx")).toHaveLength(1);
}, 60_000);

test("without the internet nothing is added, and the user is told", async () => {
  const { use, clips } = await video();
  refusal = () => {
    throw new TypeError("fetch failed");
  };
  // Not words from before: their answer is still known.
  const words = { words: "quiet harp", kind: "music" };
  await expect(use("find_sound", words)).rejects.toThrow("cannot be reached, so nothing was added");
  refusal = () => Response.json({ detail: "Request was throttled." }, { status: 429 });
  await expect(use("find_sound", words)).rejects.toThrow("nothing was added");
  expect(clips("music")).toHaveLength(0);
}, 60_000);

test("only recordings of a fitting length count, and none that was there before", () => {
  const item = (id: string, seconds: number, license = "CC0 1.0") =>
    ({ id, durationMs: seconds * 1000, license }) as StockItem;
  const items = [item("a", 3), item("b", 60), item("c", 90, "CC BY 4.0"), item("d", 5000)];
  const ids = (kind: "music" | "effect", had: string[] = []) =>
    thoseThatFit(items, kind, new Set(had)).map(({ id }) => id);
  expect(ids("music")).toEqual(["b", "c"]);
  expect(ids("music", ["b"])).toEqual(["c"]);
  expect(ids("effect")).toEqual(["a"]);
  // With enough that need no credit, those that do are left out.
  items.push(item("e", 60), item("f", 60));
  expect(ids("music")).toEqual(["b", "e", "f"]);
});
