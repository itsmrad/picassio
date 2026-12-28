import { join } from "node:path";
import { AssetRef, Op, type OpInput } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { EditSession, type SessionOptions } from "../src/agent/session.ts";
import { agentTools } from "../src/agent/tools/index.ts";
import { Assets } from "../src/assets/service.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ownerId: string;
beforeAll(async () => {
  server = await testServer();
  ownerId = (await server.signUp("ana")).userId;
  registerMediaJobs(server.services);
  await server.services.jobs.start(2);
});
afterAll(() => server.close());

/** Two clips that meet at 4.996 s and end at 12.345 s. */
async function project(options: Partial<SessionOptions> = {}) {
  const { projects, assets } = server.services;
  const { id: projectId } = await projects.create(ownerId, "Rice");
  const film = await assets.create({
    ...{ ownerId, projectId, kind: "video", name: "film.mp4", status: "ready", source: "upload" },
    ...{ mime: "video/mp4", durationMs: 20_000, hasAudio: true, width: 1920, height: 1080 },
  });
  const change = (...ops: OpInput[]) =>
    projects.commit({
      ...{ projectId, ownerId, author: "user", label: "By hand" },
      ops: ops.map((op) => Op.parse(op)),
    });
  const clip = { type: "video", assetId: film.id } as const;
  await change(
    { type: "asset.add", asset: AssetRef.parse(Assets.ref(film)) },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { ...clip, id: "clip_aaa111", startMs: 0, durationMs: 4996 },
    },
    {
      type: "clip.add",
      trackId: "trk_main",
      clip: { ...clip, id: "clip_bbb222", startMs: 4996, durationMs: 7349 },
    },
  );
  const session = await EditSession.open(server.services, {
    ...{ ownerId, projectId, groupId: crypto.randomUUID(), ...options },
  });
  const use = async (name: string, input: object = {}) => {
    const tool = agentTools(server.services).find((t) => t.name === name)!;
    return (await tool.run(session, tool.input.parse(input), new AbortController().signal)).text;
  };
  const main = () => session.doc.tracks.find((t) => t.role === "main")!.clips;
  return { session, projectId, use, main, change };
}

test("a time that was shown rounded means the edge of the clip it was read from", async () => {
  const { use, main } = await project();
  expect(await use("read_project")).toContain("12.35s long");
  // The end as shown lies after the real end, and the cut as shown lies after the real cut.
  await use("cut", { keep: [{ from: 5, to: 12.35 }] });
  expect(main().map((c) => [c.id, c.startMs, c.durationMs])).toEqual([["clip_bbb222", 0, 7349]]);
  await expect(use("cut", { ranges: [{ from: 1, to: 7.4 }] })).rejects.toThrow("past the end");
});

test("music means all music, also when it lies on two tracks", async () => {
  const { session, use } = await project();
  await use("library_sound", { sound: "easy-stroll" });
  await use("library_sound", { sound: "easy-stroll" });
  const music = () => session.doc.tracks.filter((t) => t.role === "music");
  expect(music().map((t) => t.clips.length > 0)).toEqual([true, true]);
  await use("sound", { track: "music", volume_change_db: -4 });
  expect(music().map((t) => t.gainDb)).toEqual([-4, -4]);
  await use("change_clips", { clips: ["track:music"], mute: true });
  const clips = music().flatMap((t) => t.clips);
  expect(clips.every((c) => c.type === "audio" && c.muted)).toBe(true);
});

test("a refused edit does not leave a new project name behind", async () => {
  const { projectId, use, change } = await project();
  await change({ type: "project.update", canvas: { background: "#112233" } });
  const both = { name: "Curry", background: "#ffffff" };
  await expect(use("project_settings", both)).rejects.toThrow("this edit was not made");
  const { projects } = server.services;
  expect((await projects.get(projectId, ownerId)).name).toBe("Rice");
  await use("read_project");
});

test("a file without a transcript gets one, once, and captions can follow", async () => {
  const { assets, config, ffmpeg, speech } = server.services;
  const { session, projectId, use } = await project();
  const path = join(config.DATA_DIR, "voice.wav");
  await ffmpeg.run(["-f", "lavfi", "-i", "sine=d=2", path]);
  const { id } = await assets.create({
    ...{ ownerId, projectId, kind: "audio", name: "voice.wav", mime: "audio/wav" },
    ...{ status: "uploading", source: "upload" },
  });
  await assets.ingest(await assets.get(id, ownerId), path);
  await until(async () => (await assets.get(id, ownerId)).status === "ready", 30_000);
  await session.reloadFiles();
  await use("add_media", { file: "voice.wav", how: "sound", sound: "voice" });
  await expect(use("captions", { action: "create" })).rejects.toThrow("Call transcribe");

  const real = speech.local;
  let listened = 0;
  speech.local = {
    ...{ model: "stand-in", usdPerMinute: 0 },
    listen: async () => {
      listened++;
      return { language: "en", words: [{ text: "Hello", startMs: 100, endMs: 600 }] };
    },
  } as NonNullable<typeof real>;
  try {
    await expect(use("transcribe", { file: "voice.wav" })).rejects.toThrow("choose it");
    const file = { file: "voice.wav", language: "en" };
    expect(await use("transcribe", file)).toContain("Wrote down 1 words");
    expect(await use("transcribe", file)).toContain("already");
  } finally {
    speech.local = real;
  }
  expect(listened).toBe(1);
  expect(await use("captions", { action: "create" })).toContain("Added 1 captions");
}, 60_000);

test("while the user reviews suggestions, nothing is transcribed", async () => {
  const { use } = await project({ propose: true });
  await expect(use("transcribe", { file: "film.mp4" })).rejects.toThrow("review first");
});
