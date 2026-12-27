import { copyFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Assets } from "../src/assets/service.ts";
import { registerMediaJobs } from "../src/media/index.ts";
import { registerSmartJobs } from "../src/smart/index.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
  registerMediaJobs(server.services);
  registerSmartJobs(server.services);
  await server.services.jobs.start(3);
});
afterAll(() => server.close());

/** Makes a file with FFmpeg and imports it, as an upload does. */
async function imported(kind: "video" | "audio", mime: string, name: string, ...args: string[]) {
  const { assets, config, ffmpeg } = server.services;
  const path = join(config.DATA_DIR, name);
  await ffmpeg.run([...args, path]);
  const upload = `${path}.upload`;
  copyFileSync(path, upload);
  const made = await assets.create({
    ownerId: ana.userId,
    kind,
    name,
    status: "uploading",
    source: "upload",
    mime,
    sizeBytes: (await stat(path)).size,
  });
  await assets.ingest(made, upload);
  return until(async () => {
    const asset = await assets.get(made.id, ana.userId);
    if (asset.status === "failed") throw new Error(asset.error ?? "failed");
    const playable = asset.status === "ready" && (kind === "audio" || !!asset.files.proxy);
    return playable && asset;
  }, 40_000);
}

async function run(edit: string, projectId: string, input: Record<string, unknown> = {}) {
  const started = await ana("POST", `/api/smart/${edit}`, { projectId, input });
  expect(started.status).toBe(202);
  return until(async () => {
    const job = (await ana("GET", `/api/jobs/${started.body.id}`)).body;
    return job.finishedAt && job;
  }, 50_000);
}

it("reframes an imported video in the background, and undoes it in one step", async () => {
  // A black card, then a busy picture: one cut at exactly one second.
  const asset = await imported(
    "video",
    "video/mp4",
    "two-shots.mp4",
    ...["-f", "lavfi", "-i", "color=black:s=640x360:r=30:d=1"],
    ...["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=1"],
    ...["-filter_complex", "[0:v][1:v]concat=n=2:v=1[out]", "-map", "[out]"],
  );
  const project = (await ana("POST", "/api/projects", { name: "Wide" })).body;
  await ana("POST", `/api/projects/${project.id}/commits`, {
    label: "Add clip",
    ops: [
      { type: "asset.add", asset: Assets.ref(asset) },
      {
        type: "clip.add",
        trackId: "trk_main",
        clip: { type: "video", id: "c", assetId: asset.id, startMs: 0, durationMs: 2000 },
      },
    ],
  });
  const job = await run("reframe", project.id, { aspect: "9:16" });
  expect(job).toMatchObject({ status: "succeeded", result: { changed: true } });

  const { doc } = (await ana("GET", `/api/projects/${project.id}`)).body;
  expect(doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  // The card is shown whole and the picture fills the frame, from the frame where it begins.
  const { scale } = doc.tracks[0].clips[0].transform.keyframes;
  expect(scale.map((k: { value: number }) => k.value)).toEqual([0.3164, 1]);
  expect(scale[1]).toMatchObject({ atMs: 999, ease: "hold" });

  const again = await run("reframe", project.id, { aspect: "9:16" });
  expect(again.result.changed).toBe(false);

  const undone = await ana("POST", `/api/projects/${project.id}/undo`, {});
  expect(undone.body.doc.canvas).toMatchObject({ width: 1920, height: 1080 });
}, 90_000);

it("cleans a voice once for every clip that plays it, and turns it off again", async () => {
  const asset = await imported(
    "video",
    "video/mp4",
    "memo.mp4",
    ...["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4"],
    ...["-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*220*t)*gt(sin(2*PI*2*t),0)':s=48000:d=4"],
  );
  const { assets } = server.services;
  const transcript = { language: "en", words: [{ text: "Hm", startMs: 0, endMs: 200 }] };
  const attribution = { author: "Ana", license: "CC BY 4.0", sourceUrl: "https://example.com" };
  await assets.update(asset.id, { transcript, attribution });
  const project = (await ana("POST", "/api/projects", { name: "Memo" })).body;
  const path = `/api/projects/${project.id}`;
  const clip = { type: "video", assetId: asset.id, durationMs: 2000 };
  await ana("POST", `${path}/commits`, {
    label: "Add memo",
    ops: [
      { type: "asset.add", asset: Assets.ref(asset) },
      { type: "clip.add", trackId: "trk_main", clip: { ...clip, id: "a", startMs: 0, inMs: 500 } },
      // Ends exactly where the file does.
      {
        type: "clip.add",
        trackId: "trk_main",
        clip: { ...clip, id: "b", startMs: 2000, inMs: asset.durationMs! - 2000 },
      },
    ],
  });
  const clips = async () => (await ana("GET", path)).body.doc.tracks[0].clips;
  const before = await clips();
  const job = await run("cleanVoice", project.id);
  expect(job).toMatchObject({ status: "succeeded", result: { changed: true } });
  const [first, second] = await clips();
  expect(first).toEqual({ ...before[0], assetId: first.assetId });
  expect(second).toEqual({ ...before[1], assetId: first.assetId });
  const made = await assets.get(first.assetId, ana.userId);
  expect(made).toMatchObject({
    ...{ kind: "video", status: "ready", source: "edited", generation: { from: asset.id } },
    ...{ durationMs: asset.durationMs, width: 320, height: 180, fps: asset.fps },
    ...{ transcript, attribution },
  });
  expect(Object.keys(made.files).sort()).toEqual(["original", "peaks", "proxy", "strip", "thumb"]);

  expect((await run("cleanVoice", project.id)).result.changed).toBe(false);
  await run("cleanVoice", project.id, { on: false });
  expect(await clips()).toEqual(before);
  await run("cleanVoice", project.id);
  expect((await clips())[0].assetId).toBe(made.id);

  // The copy does not need the original, but there is nothing to go back to without it.
  await assets.remove(asset.id, ana.userId);
  expect((await ana("GET", `/api/assets/${made.id}/files/original`)).status).toBe(200);
  expect(await run("cleanVoice", project.id, { on: false })).toMatchObject({
    status: "failed",
    error: "The original file was deleted, so its sound cannot come back.",
  });
  expect((await clips())[0].assetId).toBe(made.id);

  const { body: edits } = await ana("GET", "/api/smart");
  expect(edits).toContainEqual(expect.objectContaining({ note: "Removes music too." }));
}, 90_000);

it("refuses other people's projects, unknown edits, and wrong options", async () => {
  const project = (await ana("POST", "/api/projects", { name: "Mine" })).body;
  const ben = await server.signUp("ben");
  const ask = (person: typeof ana, edit: string, input = {}) =>
    person("POST", `/api/smart/${edit}`, { projectId: project.id, input });
  expect((await ask(ben, "reframe")).status).toBe(404);
  expect((await ask(ana, "constructor")).status).toBe(404);
  expect((await ask(ana, "reframe", { aspect: "7:3" })).status).toBe(400);
});
