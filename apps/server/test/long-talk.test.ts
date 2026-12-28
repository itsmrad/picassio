import { readFileSync, statSync } from "node:fs";
import { link, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { registerMediaJobs } from "../src/media/index.ts";
import type { ListenOptions } from "../src/speech/types.ts";
import { localWhisper } from "../src/speech/whisper.ts";
import { testServer, until } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer({ ELEVENLABS_API_KEY: "", SARVAM_API_KEY: "" });
  ana = await server.signUp("ana");
  const { jobs } = server.services;
  registerMediaJobs(server.services);
  await jobs.start(2);
});
afterAll(() => server.close());

const job = async (id: string) => (await ana("GET", `/api/jobs/${id}`)).body;
const make = async (name: string, ...args: string[]) => {
  const path = join(server.services.config.DATA_DIR, name);
  await server.services.ffmpeg.run([...args, path]);
  return path;
};

test("a free transcript shows how far it is, and can be stopped", async () => {
  const { assets, speech, storage } = server.services;
  const { local } = speech;
  let options: ListenOptions | undefined;
  speech.local = {
    model: "stand-in",
    usdPerMinute: 0,
    listen: (_key, _sound, given) =>
      new Promise((_, reject) => {
        options = given;
        given.signal!.addEventListener("abort", () => reject(new Error("stopped")));
      }),
  };
  try {
    const sound = await make("talk.wav", "-f", "lavfi", "-i", "sine=duration=1");
    await storage.putFile("test/talk", sound, "audio/wav");
    const { id } = await assets.create({
      ownerId: ana.userId,
      kind: "audio",
      name: "Talk",
      status: "ready",
      source: "upload",
      mime: "audio/wav",
      durationMs: 1000,
      files: { original: "test/talk" },
    });
    const { body } = await ana("POST", `/api/generate/${id}/transcript`, { language: "en" });
    await until(async () => options);
    for (const done of [0.25, 0.75]) {
      options!.say!("Listening in English", done);
      await until(async () => (await job(body.id)).progress === done);
    }
    expect((await job(body.id)).message).toBe("Listening in English");
    expect((await ana("POST", `/api/jobs/${body.id}/cancel`)).status).toBe(200);
    await until(async () => (await job(body.id)).status === "cancelled");
    expect(options!.signal!.aborted).toBe(true);
  } finally {
    speech.local = local;
  }
});

test("sound that starts after the picture is written down at its own time", async () => {
  const { assets, speech, storage } = server.services;
  const { local } = speech;
  let heardMs = 0;
  speech.local = {
    model: "stand-in",
    usdPerMinute: 0,
    listen: async (_key, sound) => {
      heardMs = (sound.samples / sound.rate) * 1000;
      return { language: "en", words: [] };
    },
  };
  try {
    const picture = ["-f", "lavfi", "-i", "color=s=64x64:d=3"];
    const late = ["-itsoffset", "1", "-f", "lavfi", "-i", "sine=d=2"];
    const video = await make("late.mp4", ...picture, ...late, "-c:v", "libx264");
    await storage.putFile("test/late", video, "video/mp4");
    const { id } = await assets.create({
      ownerId: ana.userId,
      kind: "video",
      name: "Late",
      status: "ready",
      source: "upload",
      mime: "video/mp4",
      durationMs: 3000,
      hasAudio: true,
      files: { original: "test/late" },
    });
    const { body } = await ana("POST", `/api/generate/${id}/transcript`, { language: "en" });
    await until(async () => (await job(body.id)).status === "succeeded");
    expect(Math.abs(heardMs - 3000)).toBeLessThan(150);
  } finally {
    speech.local = local;
  }
});

test("the download of the speech model tells how much is there", async () => {
  const told: number[] = [];
  const answer = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("x".repeat(2000)));
  try {
    const listening = localWhisper(join(server.services.config.DATA_DIR, "models")).listen(
      "",
      { path: "", samples: 16_000, rate: 16_000 },
      { say: (_, done) => told.push(done!) },
    );
    await expect(listening).rejects.toThrow("Something else arrived");
  } finally {
    answer.mockRestore();
  }
  expect(told[0]).toBe(0);
  expect(told.at(-1)).toBeGreaterThan(0);
  expect(told.at(-1)).toBeLessThan(0.001);
});

/** Imports a video, and gives its size and where its preview copy is. */
async function imported(path: string) {
  const { assets } = server.services;
  const { size } = statSync(path);
  const made = await assets.create({
    ownerId: ana.userId,
    kind: "video",
    name: "Noisy",
    status: "uploading",
    source: "upload",
    mime: "video/mp4",
    sizeBytes: size,
  });
  await assets.ingest(made, path);
  const { files } = await until(async () => {
    const now = await assets.get(made.id, ana.userId);
    return now.files.strip ? now : null;
  }, 50_000);
  return { size, proxy: files.proxy! };
}
const noise = (seconds: number, strength: number) => [
  ...["-f", "lavfi", "-i"],
  `testsrc2=s=1280x720:r=25:d=${seconds},noise=alls=${strength}:allf=t`,
  ...["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
];

test("a preview copy takes no more room than a strongly compressed original", async () => {
  // Noise needs far more than the 1.5 Mbit/s that this file has.
  const rate = ["-b:v", "1500k", "-maxrate", "1500k", "-bufsize", "1500k"];
  const { size, proxy } = await imported(await make("noisy.mp4", ...noise(10, 30), ...rate));
  expect(await server.services.storage.size(proxy)).toBeLessThanOrEqual(size);
}, 60_000);

test("the preview copy of a very large original stays easy to play", async () => {
  const { size, proxy } = await imported(await make("huge.mp4", ...noise(1, 100), "-qp", "0"));
  // Over 100 Mbit/s, for which x264 would choose a level above 5.
  expect(size).toBeGreaterThan(100_000_000 / 8);
  const copy = join(server.services.config.DATA_DIR, "copy.mp4");
  await server.services.storage.getFile(proxy, copy);
  const file = readFileSync(copy);
  // The level is the fourth byte of the decoder settings: 42 means 4.2.
  expect(file[file.indexOf("avcC") + 7]).toBeLessThanOrEqual(42);
}, 60_000);

test("a second download leaves the stored original alone", async () => {
  const { assets, config, jobs, stock } = server.services;
  const { id } = await assets.create({
    ownerId: ana.userId,
    kind: "image",
    name: "Rocks",
    status: "processing",
    source: "stock",
    mime: "image/png",
  });
  // An earlier try stored the upload, so both are the same file on the disk.
  const stored = join(config.DATA_DIR, "stored.png");
  await writeFile(stored, "the original");
  await mkdir(dirname(assets.uploadPath(id)), { recursive: true });
  await link(stored, assets.uploadPath(id));
  stock.fetch = async () => new Response("<html>");
  const again = await jobs.enqueue({
    type: "asset.stock",
    ownerId: ana.userId,
    payload: { assetId: id, url: "https://images.example.org/rocks.png" },
  });
  await until(async () => (await job(again.id)).status === "failed");
  expect((await job(again.id)).error).toContain("not what it should be");
  expect(readFileSync(stored, "utf8")).toBe("the original");
});

test("many cuts at once are saved with a version from before them", async () => {
  const { id } = (await ana("POST", "/api/projects", { name: "Talk" })).body;
  const commit = (label: string, ops: unknown[], commitId?: string) =>
    ana("POST", `/api/projects/${id}/commits`, { label, ops, commitId });
  const title = { id: "clp_end", type: "text", startMs: 100_000, durationMs: 1000, text: "End" };
  await commit("Add", [{ type: "clip.add", trackId: "trk_overlay", clip: title }]);
  const cuts = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      type: "range.delete",
      startMs: (count - i) * 1000,
      endMs: (count - i) * 1000 + 100,
    }));
  const versions = async () => (await ana("GET", `/api/projects/${id}/versions`)).body;
  await commit("Cut 3 parts", cuts(3));
  expect(await versions()).toEqual([]);
  // Sent twice, because the first answer got lost.
  for (let i = 0; i < 2; i++) await commit("Cut 60 parts", cuts(60), "once");
  expect(await versions()).toMatchObject([
    { name: 'Before "Cut 60 parts"', auto: true, revision: 2 },
  ]);
  const [{ id: versionId }] = await versions();
  await ana("POST", `/api/projects/${id}/versions/${versionId}/restore`, {});
  const { doc } = (await ana("GET", `/api/projects/${id}`)).body;
  const clips = doc.tracks.flatMap((t: { clips: { startMs: number }[] }) => t.clips);
  expect(clips).toMatchObject([{ startMs: 100_000 - 300 }]);
});
