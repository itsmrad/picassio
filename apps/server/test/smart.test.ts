import { copyFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Assets } from "../src/assets/service.ts";
import { assets as assetTable } from "../src/db/schema.ts";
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
  return finished(started.body.id);
}

const finished = (jobId: string) =>
  until(async () => {
    const job = (await ana("GET", `/api/jobs/${jobId}`)).body;
    return job.finishedAt && job;
  }, 50_000);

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

it("cleans a voice once, plays it instead of the original, and turns it off again", async () => {
  const asset = await imported(
    "audio",
    "audio/wav",
    "memo.wav",
    ...["-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*220*t)*gt(sin(2*PI*2*t),0)':s=48000:d=3"],
  );
  const project = (await ana("POST", "/api/projects", { name: "Memo" })).body;
  const path = `/api/projects/${project.id}`;
  const clip = { type: "audio", id: "v", assetId: asset.id, startMs: 0, durationMs: 3000 };
  await ana("POST", `${path}/commits`, {
    label: "Add memo",
    ops: [
      { type: "asset.add", asset: Assets.ref(asset) },
      { type: "clip.add", trackId: "trk_voice", clip },
    ],
  });
  const voice = async () => {
    const { doc } = (await ana("GET", path)).body;
    return doc.tracks.find((t: { id: string }) => t.id === "trk_voice").clips[0];
  };
  const job = await run("cleanVoice", project.id);
  expect(job).toMatchObject({ status: "succeeded", result: { changed: true } });
  const cleaned = await voice();
  expect(cleaned).toMatchObject({ id: "v", durationMs: 3000 });
  const made = await server.services.assets.get(cleaned.assetId, ana.userId);
  expect(made).toMatchObject({ status: "ready", source: "edited", generation: { from: asset.id } });
  expect(made.files.peaks).toBeTruthy();

  expect((await run("cleanVoice", project.id)).result.changed).toBe(false);
  await run("cleanVoice", project.id, { on: false });
  expect((await voice()).assetId).toBe(asset.id);
  await run("cleanVoice", project.id);
  expect((await voice()).assetId).toBe(made.id);
}, 90_000);

it("finds clips in a long video and makes each one its own vertical project", async () => {
  const asset = await imported(
    "video",
    "video/mp4",
    "talk.mp4",
    ...["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=65"],
    ...["-f", "lavfi", "-i", "sine=d=65", "-shortest"],
  );
  const find = () => ana("POST", "/api/smart/highlights", { assetId: asset.id });
  expect((await find()).body.error).toMatchObject({ code: "no_key" });

  const { ai, database } = server.services;
  vi.spyOn(ai, "keyFor").mockResolvedValue({ key: "test", paidBy: "platform" });
  const clip = {
    ...{ firstLine: 1, lastLine: 2, firstWords: "word10", title: "The one trick" },
    ...{ reason: "It surprises.", score: 80 },
  };
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify({ clips: [clip] }) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
  vi.spyOn(ai, "model").mockResolvedValue(model);
  expect(await finished((await find()).body.id)).toMatchObject({
    status: "failed",
    error: expect.stringContaining("Transcribe this video first"),
  });

  // Ten words to a sentence, one word a second.
  const words = Array.from({ length: 60 }, (_, i) => ({
    text: `word${i}${i % 10 === 9 ? "." : ""}`,
    startMs: i * 1000 + 200,
    endMs: i * 1000 + 700,
  }));
  await database.db
    .update(assetTable)
    .set({ transcript: { language: "en", words } })
    .where(eq(assetTable.id, asset.id));
  const { result } = await finished((await find()).body.id);
  expect(JSON.stringify(model.doGenerateCalls[0]!.prompt)).toContain("1 [0:10] word10 word11");
  const [highlight] = result.highlights;
  expect(highlight).toMatchObject({ title: "The one trick", score: 80 });

  const made = await ana("POST", "/api/smart/highlights/projects", {
    assetId: asset.id,
    clips: [highlight],
  });
  expect(made.status).toBe(202);
  const job = await finished(made.body[0].id);
  expect(job).toMatchObject({ status: "succeeded" });
  const { name, doc } = (await ana("GET", `/api/projects/${job.result.projectId}`)).body;
  expect(name).toBe("The one trick");
  expect(doc.canvas).toMatchObject({ width: 1080, height: 1920 });
  expect(doc.tracks[0].clips[0]).toMatchObject({ assetId: asset.id, inMs: highlight.startMs });
  const captions = doc.tracks.find((t: { role: string }) => t.role === "captions");
  const shown = captions.clips.flatMap((c: { words: { text: string }[] }) => c.words);
  expect(shown).toHaveLength(20);
  expect(shown[0].text).toBe("word10");
  expect(captions.clips[0].startMs + captions.clips[0].words[0].startMs).toBe(
    10_200 - highlight.startMs,
  );

  const ben = await server.signUp("ben");
  expect((await ben("POST", "/api/smart/highlights", { assetId: asset.id })).status).toBe(404);
  const theirs = { assetId: asset.id, clips: [highlight] };
  expect((await ben("POST", "/api/smart/highlights/projects", theirs)).status).toBe(404);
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
