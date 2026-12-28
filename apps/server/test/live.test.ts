import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { usage } from "../src/db/schema.ts";
import { refuseRealPeople } from "../src/generate/people.ts";
import { openRecording } from "../src/speech/pcm.ts";
import { REAL_PEOPLE } from "./fixtures/real-people.ts";
import { PAINTING, testServer, until } from "./helpers.ts";

/*
 * Real calls that cost real money, about $1.20 in all. Run them with `npm run test:live`, or
 * only those for fal with `npm run test:live -- -t fal`. The results land in `data/live`: look
 * at them and listen to them, because a test cannot tell whether a picture is any good.
 */
const LIMIT_USD = 2;
const OUT = "data/live";
const { LIVE_AI, ANTHROPIC_API_KEY, FAL_KEY, ELEVENLABS_API_KEY, SARVAM_API_KEY, FFPROBE_PATH } =
  process.env;
const { MODAL_KEY } = process.env;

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
  // Money is set aside before each call, so no call can start that would go past this.
  server = await testServer({ PLATFORM_LIMIT_USD: String(LIMIT_USD) });
  const { config, jobs, assets, storage } = server.services;
  Object.assign(config, {
    ANTHROPIC_API_KEY,
    FAL_KEY,
    MODAL_KEY,
    ELEVENLABS_API_KEY,
    SARVAM_API_KEY,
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
const { PEXELS_API_KEY, PIXABAY_API_KEY } = process.env;
const keys = Object.entries({
  anthropic: ANTHROPIC_API_KEY,
  fal: FAL_KEY,
  modal: MODAL_KEY,
  elevenlabs: ELEVENLABS_API_KEY,
  sarvam: SARVAM_API_KEY,
  pexels: PEXELS_API_KEY,
  pixabay: PIXABAY_API_KEY,
}).filter(([, key]) => key);
describe.runIf(LIVE_AI && keys.length)("saving a key", { timeout: 60_000 }, () => {
  test.each(keys)("%s", async (provider, key) => {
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

describe.runIf(LIVE_AI && MODAL_KEY)("Modal, $0.30", { timeout: 900_000, concurrent: true }, () => {
  const clip = { kind: "video", model: "modal/ltx-2.3" };

  test("a fox speaks Hindi, from words", async () => {
    const made = await make("modal-hindi.mp4", {
      ...{ ...clip, aspect: "9:16", durationMs: 5000 },
      prompt:
        'A cartoon fox in a sunny forest looks at the camera and says in Hindi: "नमस्ते दोस्तों, आज हम एक नई कहानी सुनेंगे।" Birds sing.',
    });
    expect(types(made)).toEqual(["audio", "video"]);
    const { width, height } = made.streams.find((s: { width?: number }) => s.width)!;
    expect(width / height).toBeCloseTo(9 / 16, 1);
  });
  test("a painting moves, without sound", async () => {
    const { assets, storage } = server.services;
    await storage.putFile("live/painting", PAINTING, "image/jpeg");
    const { id } = await assets.create({
      ...{ ownerId: ana.userId, kind: "image", name: "painting", mime: "image/jpeg" },
      ...{ sizeBytes: 1, status: "ready", source: "upload", files: { original: "live/painting" } },
    });
    const request = { ...clip, durationMs: 2000, prompt: "slow push in", referenceAssetIds: [id] };
    const made = await make("modal-painting.mp4", { ...request, params: { sound: false } });
    expect(types(made)).toEqual(["video"]);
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
  test("a character kept from a picture, H3 Max, $0.10", async () => {
    const { id } = await picture();
    const references = [{ assetId: id, role: "character", name: "the bicycle" }];
    const prompt = "the bicycle stands in the rain in front of a bakery";
    const request = { ...clip, durationMs: 2000, model: "fal/h3-max", prompt, references };
    expect(types(await make("h3-kept.mp4", request))).toContain("video");
  });
  test.runIf(ELEVENLABS_API_KEY)("a clip with our own voice, H3 Max, $0.15", async () => {
    const { id: voice } = await make("line.mp3", {
      kind: "voice",
      prompt: "Not again. Not today.",
    });
    const { id } = await picture();
    const request = {
      ...{ ...clip, durationMs: 3000, model: "fal/h3-max" },
      prompt: "A tired fox next to the bicycle says something, close-up",
      ...{ references: [{ assetId: id, role: "place" }], params: { soundAssetId: voice } },
    };
    expect(types(await make("h3-voice.mp4", request))).toEqual(["audio", "video"]);
  });
  test("a talking scene, Muse Video 2, $0.32", async () => {
    const { id } = await picture();
    const made = await make("muse.mp4", {
      ...{ kind: "video", model: "fal/muse-video-2", durationMs: 4000, aspect: "9:16" },
      prompt: 'A clay fox leans on the bicycle and says, "Not again."',
      references: [{ assetId: id, role: "character", name: "the bicycle" }],
    });
    expect(types(made)).toEqual(["audio", "video"]);
  });
  test("a draft, Kling 4.5 preview, $0.20", async () => {
    const { id } = await picture();
    const made = await make("kling.mp4", {
      ...{ kind: "video", model: "fal/kling-4.5-preview", durationMs: 3000, resolution: "480p" },
      prompt: "the bicycle rolls down a hill",
      references: [{ assetId: id, role: "character", name: "the bicycle" }],
    });
    expect(types(made)).toContain("video");
  });
  test.each([
    ["fal/nano-banana-3", "$0.05"],
    ["fal/muse-image-2", "$0.01"],
  ])("a new picture with the same character, %s, %s", async (model) => {
    const { id } = await picture();
    await make(`${model.slice(4)}.png`, {
      ...{ kind: "image", model, prompt: "the bicycle on a beach", aspect: "1:1" },
      references: [{ assetId: id, role: "character", name: "the bicycle" }],
    });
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

/** Not run yet when it was written, so nobody knows how often the model is wrong. */
describe.runIf(LIVE_AI && ANTHROPIC_API_KEY)("The check for real people", () => {
  test("decides the whole test set right", { timeout: 300_000 }, async () => {
    const wrong: string[] = [];
    for (const { kind, prompt, who } of REAL_PEOPLE) {
      const request = { kind, prompt, model: "any", referenceAssetIds: [], params: {} };
      const refused = await refuseRealPeople(
        server.services.ai,
        { ownerId: ana.userId, purpose: "live" },
        request,
      ).then(
        () => false,
        (error) => {
          if (error.code !== "real_person") throw error;
          return true;
        },
      );
      if (refused !== !!who) wrong.push(`${who ? "missed" : "refused for nothing"}: ${prompt}`);
    }
    console.log(`${wrong.length} of ${REAL_PEOPLE.length} wrong`);
    expect(wrong).toEqual([]);
  });
});

describe.runIf(LIVE_AI && ELEVENLABS_API_KEY)("ElevenLabs", { timeout: 120_000 }, () => {
  test("the sample of a voice, which is free", async () => {
    const [model] = (await ana("GET", "/api/generate/models?kind=voice")).body;
    const voice = model.voices.find((v: { sample: boolean }) => v.sample);
    const sound = await server.services.speech.sample(ana.userId, voice.id);
    expect(sound.length).toBeGreaterThan(10_000);
    expect(Buffer.from(sound.subarray(0, 3)).toString("latin1")).toMatch(/^(ID3|\xff[\xe0-\xff])/);
  });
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

/*
 * These cost nothing. The transcript needs `english.wav` from the test above, and downloads the
 * speech model to MODELS_DIR, about 210 MB. Openverse gives few searches a day without an account,
 * so this asks for one known picture. Pexels and Pixabay are not checked: there was no key.
 */
describe.runIf(LIVE_AI)("Free", { timeout: 300_000 }, () => {
  test("a real picture from Openverse, with its author and licence", async () => {
    const id = "610756ec-ae31-4d5e-8f03-8cc52f31b71d";
    const { body } = await ana("POST", "/api/stock", { source: "openverse", kind: "image", id });
    const asset = await until(async () => {
      const now = (await ana("GET", `/api/assets/${body.id}`)).body;
      return now.status !== "processing" && now;
    }, 60_000);
    expect(asset).toMatchObject({ status: "ready", error: null, mime: "image/jpeg" });
    expect(asset.attribution).toMatchObject({ author: "Sean MacEntee", license: "CC BY 2.0" });
    expect(asset.sizeBytes).toBeGreaterThan(10_000);
  });
  test.runIf(existsSync(`${OUT}/english.wav`))("English written down on this machine", async () => {
    const { config, speech } = server.services;
    const plain = join(config.DATA_DIR, "plain");
    const format = ["-ac", "1", "-ar", "16000", "-f", "s16le", plain];
    await server.services.ffmpeg.run(["-i", `${OUT}/english.wav`, ...format]);
    const { words } = await speech.local!.listen("", await openRecording(plain, 16_000), {});
    expect(words.map((w) => w.text).join(" ")).toMatch(
      /^Good morning\. Today we cook a simple dal/i,
    );
    for (const [i, word] of words.entries()) {
      expect(word.endMs).toBeGreaterThanOrEqual(word.startMs);
      if (i) expect(word.startMs).toBeGreaterThanOrEqual(words[i - 1]!.startMs);
    }

    // Cancelled in the middle, it stops at once, and the next one works again.
    const sound = await openRecording(plain, 16_000);
    const stop = new AbortController();
    const started = Date.now();
    setTimeout(() => stop.abort(), 100);
    await expect(speech.local!.listen("", sound, { signal: stop.signal })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
    expect((await speech.local!.listen("", sound, {})).words).toEqual(words);
  });
});
