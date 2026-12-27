import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyOps, emptyProject, type Op, Op as OpSchema, type ProjectDoc } from "@picassio/core";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/env.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { Models } from "../src/smart/models.ts";
import {
  cleanFile,
  cleanVoiceOps,
  clipsToClean,
  evenOut,
  originalVoiceOps,
  removeNoise,
} from "../src/smart/voice.ts";

const RATE = 48_000;
const parsed = (ops: Op[]) => ops.map((op) => OpSchema.parse(op));

function project(): ProjectDoc {
  const file = { name: "talk.mp4", durationMs: 60_000, hasAudio: true };
  const size = { width: 1920, height: 1080 };
  const clip = { type: "video", assetId: "talk", durationMs: 4000 };
  const on = (trackId: string, clip: object) => OpSchema.parse({ type: "clip.add", trackId, clip });
  return applyOps(emptyProject(), [
    { type: "asset.add", asset: { ...file, ...size, id: "talk", kind: "video" } },
    { type: "asset.add", asset: { ...file, id: "memo", kind: "audio", width: null, height: null } },
    on("trk_main", { ...clip, id: "a", startMs: 0, inMs: 1000, gainDb: -3 }),
    on("trk_main", { ...clip, id: "b", startMs: 4000, inMs: 9000, speed: 2 }),
    on("trk_main", { ...clip, id: "quiet", startMs: 8000, muted: true }),
    on("trk_voice", { type: "audio", id: "v", assetId: "memo", startMs: 2000, durationMs: 1000 }),
    on("trk_music", { type: "audio", id: "m", assetId: "memo", startMs: 0, durationMs: 9000 }),
  ]);
}
const clean = (from: string) => ({
  ...{ id: `${from}-clean`, kind: "audio" as const, name: "clean", durationMs: 60_000 },
  ...{ width: null, height: null, hasAudio: true },
});

describe("clean voice in a project", () => {
  it("plays the clean sound at the same place, and can be turned off again", () => {
    const doc = project();
    const clips = clipsToClean(doc);
    expect(clips.map((c) => c.id)).toEqual(["a", "b", "v"]);
    const cleaned = new Map(["talk", "memo"].map((id) => [id, clean(id)]));
    const next = applyOps(doc, parsed(cleanVoiceOps(doc, clips, cleaned)));

    const sounds = next.tracks.filter((t) => t.role === "voice").flatMap((t) => t.clips);
    expect(sounds.filter((c) => c.type === "audio" && c.assetId === "talk-clean")).toMatchObject([
      { startMs: 4000, inMs: 9000, durationMs: 4000, speed: 2 },
      { startMs: 0, inMs: 1000, durationMs: 4000, gainDb: -3 },
    ]);
    expect(sounds.find((c) => c.id === "v")).toMatchObject({ assetId: "memo-clean" });
    expect(next.tracks[0]!.clips).toMatchObject([{ muted: true }, { muted: true }, {}]);
    expect(next.tracks.find((t) => t.role === "music")!.clips).toMatchObject([{ assetId: "memo" }]);

    const originals = new Map(["talk", "memo"].map((id) => [`${id}-clean`, doc.assets[id]!]));
    const back = applyOps(next, parsed(originalVoiceOps(next, originals)));
    expect(back.tracks[0]).toEqual(doc.tracks[0]);
    expect(back.tracks.find((t) => t.id === "trk_voice")).toEqual(doc.tracks[3]);
  });
});

/** Middle loudness in dB of the quarter seconds from `from` to `to`. */
function level(sound: Int16Array, from: number, to: number) {
  const size = RATE / 4;
  const levels: number[] = [];
  for (let at = from * RATE; at + size <= to * RATE; at += size) {
    const power = sound.subarray(at, at + size).reduce((sum, v) => sum + (v / 32768) ** 2, 0);
    levels.push(10 * Math.log10(power / size + 1e-10));
  }
  return levels.sort((a, b) => a - b)[Math.floor(levels.length / 2)]!;
}

describe("clean voice on a file", () => {
  const config = loadConfig({ DATA_DIR: mkdtempSync(join(tmpdir(), "picassio-voice-")) });
  const services = { ffmpeg: new Ffmpeg(config), models: new Models(config) };
  const at = (name: string) => join(config.DATA_DIR, name);
  // A buzz at a changing pitch, in syllables.
  const buzz = [1, 2, 3, 4, 5, 6, 8, 10, 13, 17, 21]
    .map((n) => `sin(${n}*(2*PI*130*t+6*sin(2*PI*0.7*t)))/${n}`)
    .join("+");
  const voice = `0.12*(${buzz})*max(0,sin(2*PI*2*t))`;
  const pcm = async (path: string) => {
    const raw = ["-f", "s16le", "-ac", "1", "-ar", String(RATE), "pipe:1"];
    const { stdout } = await services.ffmpeg.run(["-i", path, ...raw]);
    return new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length / 2);
  };

  it("brings a quiet speaker up to a loud one, but not the pauses", async () => {
    const speakers = `${voice}*if(lt(t,8),1,if(lt(t,9),0.002,0.18))`;
    const input = ["-f", "lavfi", "-i", `aevalsrc='${speakers}':s=${RATE}:d=17`];
    await services.ffmpeg.run([...input, at("two.wav")]);
    await evenOut(services.ffmpeg, at("two.wav"), at("even.flac"));
    const [before, after] = [await pcm(at("two.wav")), await pcm(at("even.flac"))];
    expect(level(before, 1, 7) - level(before, 11, 17)).toBeGreaterThan(14);
    expect(Math.abs(level(after, 1, 7) - level(after, 11, 17))).toBeLessThan(6);
    expect(level(after, 1, 7) - level(after, 8.25, 8.75)).toBeGreaterThan(25);
    expect((await services.ffmpeg.loudness(at("even.flac"))).truePeakDb).toBeLessThan(-1);
  }, 30_000);

  it("takes away hiss and hum, and keeps every moment in its place", async () => {
    const length = 15_017;
    const beeps = "0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.05)*gt(t,0.5)";
    const speech = `${voice}*lt(mod(t,5),3)`;
    await services.ffmpeg.run(
      ["-f", "lavfi", "-i", `aevalsrc='${speech}+${beeps}':s=${RATE}:d=${length / 1000}`].concat(
        ["-f", "lavfi", "-i", `anoisesrc=color=pink:r=${RATE}:a=0.02:seed=1:d=${length / 1000}`],
        ["-f", "lavfi", "-i", `aevalsrc=0.02*sin(2*PI*50*t):s=${RATE}:d=${length / 1000}`],
        ["-filter_complex", "amix=3:normalize=0", at("noisy.wav")],
      ),
    );
    const { signal } = new AbortController();
    await removeNoise(services, at("noisy.wav"), length, at("clean.flac"), {
      signal,
      partMs: 6000,
    });
    const [before, after] = [await pcm(at("noisy.wav")), await pcm(at("clean.flac"))];
    expect(Math.abs(after.length - before.length)).toBeLessThan(RATE / 1000);
    for (const pause of [3.3, 8.3, 13.3]) {
      const quieter = level(before, pause, pause + 0.5) - level(after, pause, pause + 0.5);
      expect(quieter, `pause at ${pause} s`).toBeGreaterThan(10);
    }
    // The start of a beep is found at the same sample, give or take 5 ms.
    const start = (sound: Int16Array, second: number) => {
      const near = sound.subarray((second - 0.3) * RATE, (second + 0.3) * RATE);
      const loudest = near.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      return near.findIndex((v) => Math.abs(v) > loudest / 2) / RATE;
    };
    // Parts meet at 6 and 12 seconds.
    for (const second of [4, 9, 13, 14]) {
      expect(start(after, second), `beep at ${second} s`).toBeCloseTo(start(before, second), 2);
    }
  }, 60_000);

  it("says so when there is nothing to hear", async () => {
    await services.ffmpeg.run(["-f", "lavfi", "-i", "anullsrc=r=48000:d=2", at("silence.wav")]);
    const { signal } = new AbortController();
    const cleaning = cleanFile(services, at("silence.wav"), 2000, at("none.flac"), { signal });
    await expect(cleaning).rejects.toThrow("No voice was found");
  }, 30_000);
});
