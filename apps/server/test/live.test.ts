import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { usage } from "../src/db/schema.ts";
import { testServer, until } from "./helpers.ts";

/*
 * Real calls that cost real money, about $0.40 in all. Run them with `npm run test:live`, or
 * only those for fal with `npm run test:live -- -t fal`. The results land in `data/live`: look
 * at them and listen to them, because a test cannot tell whether a picture is any good.
 */
const LIMIT_USD = 2;
const OUT = "data/live";
const { LIVE_AI, ANTHROPIC_API_KEY, FAL_KEY, ELEVENLABS_API_KEY, SARVAM_API_KEY, FFPROBE_PATH } =
  process.env;

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;

const probe = (path: string) => {
  const what = "stream=codec_type,codec_name,width,height:format=duration";
  const args = ["-v", "error", "-show_entries", what, "-of", "json", path];
  return JSON.parse(execFileSync(FFPROBE_PATH ?? "ffprobe", args).toString()) as {
    streams: { codec_type: string; width?: number; height?: number }[];
    format: { duration?: string };
  };
};

beforeAll(async () => {
  if (!LIVE_AI) return;
  mkdirSync(OUT, { recursive: true });
  server = await testServer();
  const { config, jobs, assets, storage } = server.services;
  // Money is set aside before each call, so no call can start that would go past this.
  Object.assign(config, {
    FAL_KEY,
    ELEVENLABS_API_KEY,
    SARVAM_API_KEY,
    PLATFORM_LIMIT_USD: LIMIT_USD,
  });
  ana = await server.signUp("ana");
  // Stands in for the media worker.
  jobs.handle("asset.ingest", async ({ job }) => {
    const { assetId, path } = job.payload as { assetId: string; path: string };
    const file = `live/${assetId}`;
    await storage.putFile(file, path, "application/octet-stream");
    const { format, streams } = probe(path);
    await assets.update(assetId, {
      status: "ready",
      files: { original: file },
      durationMs: format.duration ? Math.round(Number(format.duration) * 1000) : null,
      hasAudio: streams.some((s) => s.codec_type === "audio"),
    });
    return {};
  });
  await jobs.start(2);
});

afterAll(async () => {
  if (!server) return;
  const rows = await server.services.database.db.select().from(usage);
  const lines = rows.map((r) => `${r.provider} ${r.model} ${r.status} $${r.costUsd}`);
  const total = rows.reduce((sum, r) => sum + r.costUsd, 0);
  writeFileSync(`${OUT}/spent.txt`, `${lines.join("\n")}\nTotal $${total.toFixed(4)}\n`);
  await server.close();
});

/** Makes something for real, keeps a copy in `data/live`, and returns the asset with its streams. */
async function make(name: string, request: object) {
  const { status, body } = await ana("POST", "/api/generate", request);
  expect(status, JSON.stringify(body)).toBe(201);
  const asset = await until(async () => {
    const { body: now } = await ana("GET", `/api/assets/${body.id}`);
    return ["ready", "failed"].includes(now.status) && now;
  }, 600_000);
  expect(asset.error).toBeNull();
  const path = `${OUT}/${name}`;
  copyFileSync(server.services.assets.uploadPath(asset.id), path);
  return { ...asset, ...probe(path) };
}
const types = (made: { streams: { codec_type: string }[] }) =>
  made.streams.map((s) => s.codec_type).sort();

/** Free: each provider is only asked whether it knows the key. */
describe.runIf(LIVE_AI)("saving a key", { timeout: 60_000 }, () => {
  const keys = {
    anthropic: ANTHROPIC_API_KEY,
    fal: FAL_KEY,
    elevenlabs: ELEVENLABS_API_KEY,
    sarvam: SARVAM_API_KEY,
  };
  test.each(Object.entries(keys).filter(([, key]) => key))("%s", async (provider, key) => {
    const save = (value: string) => ana("PUT", `/api/providers/${provider}/key`, { key: value });
    // The same shape, but wrong.
    const wrong = await save(`${key!.slice(0, -6)}000000`);
    expect(wrong.body.error?.code).toBe("bad_key");
    const right = await save(key!);
    expect(right.status, right.body.error?.message).toBe(200);
    expect(JSON.stringify(right.body)).not.toContain(key!);
    await ana("DELETE", `/api/providers/${provider}/key`);
  });
});

describe.runIf(LIVE_AI && FAL_KEY)("fal", { timeout: 900_000, concurrent: true }, () => {
  let bicycle: Promise<{ id: string; streams: { width?: number; height?: number }[] }> | undefined;
  const picture = () => {
    bicycle ??= make("image.jpg", {
      kind: "image",
      prompt: "a red bicycle against a white wall, morning light",
      aspect: "16:9",
    });
    return bicycle;
  };
  const clip = { kind: "video", durationMs: 1000, resolution: "480p" };

  test("image", async () => {
    const [stream] = (await picture()).streams;
    expect(stream!.width! / stream!.height!).toBeCloseTo(16 / 9, 1);
  });
  test("image edit", async () => {
    const { id } = await picture();
    const prompt = "Make the bicycle blue. Keep everything else.";
    await make("edit.png", { kind: "image", prompt, referenceAssetIds: [id] });
  });
  test("video from words", async () => {
    const made = await make("words.mp4", { ...clip, prompt: "waves on a beach, slow pan" });
    expect(types(made)).toEqual(["audio", "video"]);
  });
  test("video from a picture", async () => {
    const { id } = await picture();
    const request = { ...clip, prompt: "slow push in", referenceAssetIds: [id] };
    expect(types(await make("picture.mp4", request))).toContain("video");
  });
  test("music", async () => {
    const model = "fal/minimax-music-2.6";
    const made = await make("music.mp3", {
      kind: "music",
      model,
      prompt: "short calm lo-fi piano",
    });
    expect(types(made)).toContain("audio");
  });
  test("sound effect", async () => {
    const model = "fal/cassette-sfx";
    await make("whoosh.wav", { kind: "sfx", model, prompt: "whoosh", durationMs: 1000 });
  });
});

describe.runIf(LIVE_AI && ELEVENLABS_API_KEY)("ElevenLabs", { timeout: 120_000 }, () => {
  test("voice with word times, and its transcript", async () => {
    const asset = await make("hello.mp3", {
      kind: "voice",
      prompt: "[excited] Hello there, friend.",
    });
    expect(asset.transcript.words.map((w: { text: string }) => w.text)).toEqual([
      "Hello",
      "there,",
      "friend.",
    ]);
    const { body } = await ana("POST", `/api/generate/${asset.id}/transcript`, {});
    const job = await until(async () => {
      const { body: now } = await ana("GET", `/api/jobs/${body.id}`);
      return ["succeeded", "failed"].includes(now.status) && now;
    }, 60_000);
    expect(job.error).toBeNull();
  });
  test("sound effect", async () => {
    const request = { kind: "sfx", prompt: "short camera shutter click", durationMs: 1000 };
    expect(types(await make("shutter.mp3", request))).toEqual(["audio"]);
  });
});

describe.runIf(LIVE_AI && SARVAM_API_KEY)("Sarvam", { timeout: 120_000 }, () => {
  const model = "sarvam/bulbul-v4-flash";
  test.each([
    ["hindi.wav", "नमस्ते, आज हम एक नया वीडियो बनाएंगे।"],
    ["english.wav", "Good morning. Today we cook a simple dal."],
  ])("voice with word times: %s", async (name, prompt) => {
    const { transcript } = await make(name, { kind: "voice", model, prompt });
    expect(transcript.words.length).toBeGreaterThan(5);
  });
});
