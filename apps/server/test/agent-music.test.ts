import { join } from "node:path";
import {
  AssetRef,
  clipEnd,
  isSourced,
  Op,
  type OpInput,
  type ProjectDoc,
  type TrackRole,
} from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startOnBeat } from "../src/agent/music.ts";
import { EditSession } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { assets as assetTable } from "../src/db/schema.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
}, 60_000);
afterAll(() => server.close());

/** A project with pictures one after the other, each this long. */
async function photos(lengths: number[], zoom = false) {
  const { projects, database } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Trip");
  const [row] = await database.db
    .insert(assetTable)
    .values({
      ...{ id: `ast_${crypto.randomUUID().slice(0, 12)}`, ownerId, projectId, kind: "image" },
      ...{ name: "hill.jpg", mime: "image/jpeg", status: "ready", source: "upload" },
      ...{ width: 1080, height: 1920, hasAudio: false },
    } as typeof assetTable.$inferInsert)
    .returning();
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID() },
  });
  const edit = (...ops: OpInput[]) =>
    session.edit(
      "Set up",
      ops.map((op) => Op.parse(op)),
    );
  let at = 0;
  const clips = lengths.map((durationMs, i): OpInput => {
    const scale = [
      { atMs: 0, value: 1 },
      { atMs: durationMs, value: 1.1 },
    ];
    const startMs = at;
    at += durationMs;
    return {
      type: "clip.add",
      trackId: "trk_main",
      clip: {
        ...{ type: "image", id: `clp_${i}`, assetId: row!.id, name: "hill", startMs, durationMs },
        ...(zoom && { transform: { keyframes: { scale } } }),
      },
    };
  });
  await edit({ type: "asset.add", asset: AssetRef.parse(row) }, ...clips);
  const use = async (name: string, input: object) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return (await tool.run(session, tool.input.parse(input))).text;
  };
  return { session, use, edit, assetId: row!.id };
}

const clipsOf = (doc: ProjectDoc, role: TrackRole) =>
  doc.tracks.filter((t) => t.role === role).flatMap((t) => t.clips);
const cuts = (doc: ProjectDoc) =>
  clipsOf(doc, "main")
    .slice(1)
    .map((c) => c.startMs);

/** Music with a hit every 0.6 s, the first of four louder, as somebody's own file. */
const BEAT = 600;
async function tune(session: EditSession, seconds: number) {
  const { assets, ffmpeg, config } = server.services;
  const { projectId } = session.options;
  const path = join(config.DATA_DIR, `${crypto.randomUUID()}.wav`);
  const hit = `(0.4+0.4*lt(mod(t,2.4),0.6))*exp(-25*mod(t,0.6))*sin(2*PI*180*t)`;
  await ffmpeg.run(["-f", "lavfi", "-i", `aevalsrc='${hit}':d=${seconds}:s=44100`, path]);
  const { id } = await assets.create({
    ...{ name: "Tune", mime: "audio/wav", kind: "audio", ownerId, projectId },
    ...{ status: "uploading", source: "upload" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
  await session.reloadFiles();
  return session.assets.of(id);
}

/** How far each cut is from the nearest beat of the tune. */
function offBeat(doc: ProjectDoc) {
  const music = clipsOf(doc, "music").filter(isSourced);
  return cuts(doc).map((ms) => {
    const clip = music.find((c) => c.startMs <= ms && clipEnd(c) > ms)!;
    const since = (ms - clip.startMs + clip.inMs) % BEAT;
    return Math.min(since, BEAT - since);
  });
}

const UNEVEN = [2130, 1710, 2380, 1990, 2240, 1650, 2300, 1900];
const TOTAL = UNEVEN.reduce((a, b) => a + b);

test("photos get cuts on the beats of the user's own music, and one end for both", async () => {
  const { session, use } = await photos(UNEVEN, true);
  await use("add_media", { file: await tune(session, 30), how: "sound" });
  const said = await use("cuts_on_beat", {});
  expect(said).toMatch(/(\d+) of 7 cuts are on a beat/);
  const { doc } = session;
  // One frame at 30 pictures a second, and what the ear cannot tell.
  for (const ms of offBeat(doc)) expect(ms).toBeLessThanOrEqual(50);
  const main = clipsOf(doc, "main");
  for (const [i, clip] of main.entries()) {
    expect(clip.startMs).toBe(i ? clipEnd(main[i - 1]!) : 0);
    expect(Math.abs(clip.durationMs - UNEVEN[i]!)).toBeLessThanOrEqual(800);
    // The slow zoom still lasts as long as its picture.
    const { scale } = (clip as { transform: { keyframes: { scale: { atMs: number }[] } } })
      .transform.keyframes;
    expect(scale.at(-1)!.atMs).toBe(clip.durationMs);
  }
  expect(clipEnd(main.at(-1)!)).toBe(TOTAL);
  const music = clipsOf(doc, "music").at(-1)!;
  expect(clipEnd(music)).toBe(TOTAL);
  expect(music).toMatchObject({ fadeOutMs: 1500 });
}, 60_000);

test("a title moves with its picture, and the voice keeps the pictures where they belong", async () => {
  const { session, use, edit } = await photos([2000, 2000, 2000]);
  await use("add_media", { file: await tune(session, 30), how: "sound" });
  const before = cuts(session.doc);
  await edit(
    { type: "track.add", track: { id: "trk_t", kind: "visual", role: "overlay", name: "Text" } },
    {
      type: "clip.add",
      trackId: "trk_t",
      clip: { type: "text", id: "clp_t", text: "Day two", startMs: 2000, durationMs: 2000 },
    },
  );
  expect(before).toEqual([2000, 4000]);
  await use("cuts_on_beat", {});
  const [first, second] = cuts(session.doc);
  expect([first, second]).not.toEqual(before);
  for (const ms of offBeat(session.doc)) expect(ms).toBeLessThanOrEqual(50);
  const title = clipsOf(session.doc, "overlay")[0]!;
  expect([title.startMs, clipEnd(title)]).toEqual([first, second]);
  expect(await use("cuts_on_beat", {})).toContain("Nothing changed");
}, 60_000);

test("music that ended with the film still does when the film gets longer or shorter", async () => {
  const { session, use, edit, assetId } = await photos([20_000, 20_000]);
  await use("add_media", { file: await tune(session, 45), how: "sound" });
  const longer = async (id: string, startMs: number, durationMs: number) =>
    edit({
      type: "clip.add",
      trackId: "trk_main",
      clip: { type: "image", id, assetId, name: "hill", startMs, durationMs },
    });
  const musicEnd = () => Math.max(...clipsOf(session.doc, "music").map(clipEnd));
  const gaps = () => {
    const music = clipsOf(session.doc, "music");
    return music.slice(1).map((clip, i) => clip.startMs - clipEnd(music[i]!));
  };
  expect(musicEnd()).toBe(40_000);
  await longer("clp_a", 40_000, 90_000);
  expect(musicEnd()).toBe(130_000);
  expect(gaps().every((gap) => gap === 0)).toBe(true);
  const fades = clipsOf(session.doc, "music").map((c) => (isSourced(c) ? c.fadeOutMs : 0));
  expect(fades.at(-1)).toBe(1500);
  expect(fades.slice(0, -1).every((ms) => ms === 0)).toBe(true);

  await use("cut", { ranges: [{ from: 100, to: 130 }] });
  expect(musicEnd()).toBe(100_000);
  // What a person ended earlier stays so.
  const last = clipsOf(session.doc, "music").at(-1)!;
  // Pieces repeat at different times, so where the last clip begins depends on the piece.
  const early = Math.round((last.startMs + 100_000) / 2);
  await edit({ type: "clip.trim", clipId: last.id, edge: "end", toMs: early });
  await longer("clp_b", 100_000, 5000);
  expect(musicEnd()).toBe(early);
}, 60_000);

test("where cuts have to stay, the music begins so that its beats meet them", async () => {
  const beats = Array.from({ length: 40 }, (_, i) => 130 + i * BEAT);
  const cutsMs = [1500, 3300, 6900];
  const start = startOnBeat(beats, cutsMs);
  for (const ms of cutsMs) {
    const since = (ms + start - 130) % BEAT;
    expect(Math.min(since, BEAT - since)).toBeLessThanOrEqual(10);
  }
  expect(startOnBeat([], cutsMs)).toBe(0);
  await expect(photos([5000, 5000]).then((p) => p.use("cuts_on_beat", {}))).rejects.toThrow(
    "no music with a clear beat",
  );
});
