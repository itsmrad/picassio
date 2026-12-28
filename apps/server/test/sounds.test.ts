import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { beatsIn, hasBeat, SOUNDS, soundClips } from "@picassio/core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { soundFiles } from "../src/assets/service.ts";
import { testServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof testServer>>;
let ana: Awaited<ReturnType<typeof server.signUp>>;
beforeAll(async () => {
  server = await testServer();
  ana = await server.signUp("ana");
}, 60_000);
afterAll(() => server.close());

test("every sound has its files, and a waveform as long as the sound", async () => {
  const { storage } = server.services;
  let bytes = 0;
  for (const sound of SOUNDS) {
    const { original, peaks } = soundFiles(sound);
    bytes += (await storage.size(original))!;
    const waveform = await buffer(storage.read(peaks));
    expect(Math.abs(waveform.length - sound.durationMs / 10), sound.id).toBeLessThanOrEqual(1);
    expect(Math.max(...waveform), sound.id).toBeGreaterThan(20);
  }
  expect(bytes).toBeLessThan(24_000_000);
  expect(new Set(SOUNDS.map((s) => s.id)).size).toBe(SOUNDS.length);
});

const music = SOUNDS.filter((s) => s.kind === "music");
test.each(music)(
  "$id is as loud as the others, and its beats and rises are where it says",
  async (sound) => {
    const { ffmpeg, storage, config } = server.services;
    const path = join(config.DATA_DIR, `${sound.id}.webm`);
    await storage.getFile(soundFiles(sound).original, path);
    const { stdout } = await ffmpeg.run([
      ...["-i", path, "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"],
    ]);
    /** Loudness in dB every 10 ms. */
    const levels = Array.from({ length: Math.floor(stdout.length / 160) }, (_, i) => {
      let sum = 1;
      for (let at = i * 160; at < (i + 1) * 160; at += 2) sum += stdout.readInt16LE(at) ** 2;
      return 10 * Math.log10(sum / 80);
    });
    const mean = (from: number, to: number) => {
      const part = levels.slice(Math.max(0, Math.round(from / 10)), Math.round(to / 10));
      return part.reduce((sum, db) => sum + db, 0) / part.length;
    };
    expect((await ffmpeg.loudness(path)).lufs).toBeCloseTo(-20, 0);
    const { startMs, endMs } = sound.loop!;
    for (const ms of sound.risesMs ?? []) {
      expect(ms).toBeLessThan(endMs);
      expect(mean(ms, ms + 4000), `rise at ${ms}`).toBeGreaterThan(mean(ms - 4000, ms));
    }
    if (!hasBeat(sound)) return;
    // The loop is whole bars, so the beat goes on when it repeats.
    const bars = (endMs - startMs) / (240_000 / sound.tempo!);
    expect(Math.abs(bars - Math.round(bars))).toBeLessThan(0.02);
    // Sound grows more at the beats than at other moments.
    const grows = (ms: number) => Math.max(0, mean(ms, ms + 40) - mean(ms - 40, ms));
    const beats = beatsIn(sound, { startMs: 0, inMs: 100, durationMs: endMs - 200 }).filter(
      (ms) => ms > 100,
    );
    const every = 60_000 / sound.tempo!;
    const total = (shift: number) =>
      beats.reduce((sum, ms) => sum + grows(ms + 100 + shift * every), 0);
    const others = [0.18, 0.36, 0.64, 0.82].map(total);
    expect(total(0)).toBeGreaterThan(1.3 * (others.reduce((a, b) => a + b, 0) / others.length));
  },
  60_000,
);

test("a sound becomes a ready asset that takes no storage and can go on the timeline", async () => {
  const { assets } = server.services;
  const projectId = (await ana("POST", "/api/projects", { name: "p" })).body.id;
  const add = (body = {}) => ana("POST", "/api/sounds/easy-stroll", { projectId, ...body });
  const { body: asset } = await add();
  expect(asset).toMatchObject({ kind: "audio", status: "ready", hasAudio: true, sizeBytes: 0 });
  expect((await add()).body.id).toBe(asset.id);
  expect((await add({ projectId: null })).body.id).not.toBe(asset.id);
  expect(await assets.usedBytes(ana.userId)).toBe(0);

  const commit = await ana("POST", `/api/projects/${projectId}/commits`, {
    ops: [
      { type: "asset.add", asset: { ...asset, files: undefined } },
      {
        type: "clip.add",
        trackId: "trk_music",
        clip: {
          id: "clp_1",
          type: "audio",
          assetId: asset.id,
          startMs: 0,
          durationMs: asset.durationMs,
        },
      },
    ],
    label: "Add music",
  });
  expect(commit.status, JSON.stringify(commit.body)).toBeLessThan(300);

  // Taking it away keeps the shared file, and it can be added again.
  await ana("DELETE", `/api/assets/${asset.id}`);
  expect((await ana("GET", `/api/assets/${asset.id}`)).status).toBe(404);
  await add();
  for (const file of ["original", "proxy"]) {
    const { status, headers } = await ana("GET", `/api/assets/${asset.id}/files/${file}`);
    expect([status, headers.get("content-type")]).toEqual([200, "audio/webm"]);
  }
});

test("other people get their own copy, and unknown sounds or projects are refused", async () => {
  const bob = await server.signUp("bob");
  const { body: hers } = await ana("POST", "/api/sounds/pop", {});
  const { body: his } = await bob("POST", "/api/sounds/pop", {});
  expect(his.id).not.toBe(hers.id);
  expect((await bob("GET", `/api/assets/${hers.id}`)).status).toBe(404);
  const projectId = (await ana("POST", "/api/projects", { name: "p" })).body.id;
  expect((await bob("POST", "/api/sounds/pop", { projectId })).status).toBe(404);
  expect((await ana("POST", "/api/sounds/nope", {})).status).toBe(404);
  expect((await ana("GET", "/api/sounds/..%2F..%2Fpackage/file")).status).toBe(404);
  expect((await server.anonymous("GET", "/api/sounds")).status).toBe(401);
});

test("sounds can be heard before they are added", async () => {
  expect((await ana("GET", "/api/sounds")).body).toHaveLength(SOUNDS.length);
  const part = await server.app.request("/api/sounds/pop/file", {
    headers: { cookie: ana.cookie, range: "bytes=0-3" },
  });
  expect([part.status, part.headers.get("content-type")]).toEqual([206, "audio/webm"]);
  // How every WebM file begins.
  expect(Buffer.from(await part.arrayBuffer()).toString("hex")).toBe("1a45dfa3");
});

test("nothing can change or delete the library", async () => {
  const { storage } = server.services;
  const { original } = soundFiles(SOUNDS[0]!);
  await storage.remove([original]);
  await expect(storage.putFile(original, "x", "audio/webm")).rejects.toThrow();
  expect(await storage.size(original)).toBeGreaterThan(0);
});

test("music repeats between its loop points until the video ends", () => {
  const music = SOUNDS.find((s) => s.id === "easy-stroll")!;
  const { startMs, endMs } = music.loop!;
  const clips = soundClips(music, 150_000);
  expect(clips[0]).toEqual({ startMs: 0, inMs: 0, durationMs: endMs });
  expect(clips[1]).toEqual({ startMs: endMs, inMs: startMs, durationMs: endMs - startMs });
  const last = clips.at(-1)!;
  expect(last.startMs + last.durationMs).toBe(150_000);
  for (const c of clips) expect(c.inMs + c.durationMs).toBeLessThanOrEqual(music.durationMs);
  expect(soundClips(music, 5000)).toEqual([{ startMs: 0, inMs: 0, durationMs: 5000 }]);
  const pop = SOUNDS.find((s) => s.id === "pop")!;
  expect(soundClips(pop, 5000)).toEqual([{ startMs: 0, inMs: 0, durationMs: pop.durationMs }]);
});
