import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyOps, emptyProject, type Op, Op as OpSchema, type ProjectDoc } from "@picassio/core";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/env.ts";
import { Ffmpeg, FROM_ZERO } from "../src/media/ffmpeg.ts";
import { useCopies } from "../src/smart/copies.ts";
import { Models } from "../src/smart/models.ts";
import { cleanFile, clipsToClean, evenOut, removeNoise, withSound } from "../src/smart/voice.ts";
import { VOICE } from "./helpers.ts";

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

describe("clean voice in a project", () => {
  it("changes only which file a clip plays, and can be turned off again", () => {
    const doc = project();
    const clips = clipsToClean(doc);
    expect(clips.map((c) => c.id)).toEqual(["a", "b", "v"]);
    const copy = (id: string) => ({ ...doc.assets[id]!, id: `${id}-clean` });
    const ops = useCopies(
      doc,
      clips.map((clip) => ({ clip, asset: copy(clip.assetId) })),
    );
    const next = applyOps(doc, parsed(ops));

    const [main, , , voice, music] = doc.tracks;
    const [a, b, quiet] = main!.clips;
    const assetId = "talk-clean";
    expect(next.tracks[0]!.clips).toEqual([{ ...a, assetId }, { ...b, assetId }, quiet]);
    expect(next.tracks[3]!.clips).toEqual([{ ...voice!.clips[0], assetId: "memo-clean" }]);
    expect(next.tracks[4]).toEqual(music);

    const swaps = clipsToClean(next).map((clip) => {
      return { clip, asset: doc.assets[clip.assetId.replace("-clean", "")]! };
    });
    const back = applyOps(next, parsed(useCopies(next, swaps)));
    expect(back.tracks).toEqual(doc.tracks);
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
  afterAll(() => rmSync(config.DATA_DIR, { recursive: true, force: true }));
  const at = (name: string) => join(config.DATA_DIR, name);
  const pcm = async (path: string) => {
    const raw = ["-f", "s16le", "-ac", "1", "-ar", String(RATE), "pipe:1"];
    const { stdout } = await services.ffmpeg.run(["-i", path, ...raw]);
    return new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length / 2);
  };

  it("brings a quiet speaker up to a loud one, but not the pauses", async () => {
    const speakers = `${VOICE}*if(lt(t,8),1,if(lt(t,9),0.002,0.18))`;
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
    const speech = `${VOICE}*lt(mod(t,5),3)`;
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

  const uneven = ["-vf", "select='not(mod(n,3))+lt(mod(n,20),7)'", "-fps_mode", "vfr"];
  const h264 = ["-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-pix_fmt", "yuv420p"];
  it.each([
    ["mp4", "video/mp4", "sound", [...uneven, ...h264, "-c:a", "aac"]],
    ["mp4", "video/mp4", "picture", [...h264, "-c:a", "aac"]],
    ["mov", "video/quicktime", "sound", ["-c:v", "prores_ks", "-c:a", "pcm_s16le"]],
    ["webm", "video/webm", "sound", [...uneven, "-c:v", "libvpx", "-c:a", "libopus"]],
    ["mkv", "video/x-matroska", "sound", [...uneven, ...h264, "-c:a", "mp3"]],
    ["mkv", "video/x-matroska", "picture", ["-c:v", "libx264", "-c:a", "flac"]],
  ])(
    "swaps the sound of an %s (%s) in which the %s starts late",
    async (kind, mime, late, how) => {
      const { ffmpeg } = services;
      const name = `${late}-${how.length}.${kind}`;
      const offset = (what: string) => (what === late ? ["-itsoffset", "0.7"] : []);
      const beeps = "0.5*sin(2*PI*1000*t)*between(mod(t,1),0.3,0.4)";
      await ffmpeg.run([
        ...[...offset("picture"), "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=5"],
        ...[...offset("sound"), "-f", "lavfi", "-i", `aevalsrc='${beeps}':s=${RATE}:d=5`],
        ...["-map", "0:v", "-map", "1:a", ...how, at(name)],
      ]);
      const before = await ffmpeg.probe(at(name));
      const sound = ["-map", "0:a", "-af", FROM_ZERO, "-ac", "1", "-ar", String(RATE)];
      await ffmpeg.run(["-i", at(name), ...sound, at(`${name}.flac`)]);
      const copy = await withSound(ffmpeg, at(name), at(`${name}.flac`), at(`${name}.copy`));
      expect(copy).toBe(mime);

      const after = await ffmpeg.probe(at(`${name}.copy`));
      expect(after.mimes).toContain(mime);
      expect(after.video).toEqual(before.video);
      expect(Math.abs(after.durationMs - before.durationMs)).toBeLessThan(40);
      // Every frame, with its time.
      const frames = async (path: string) => {
        const every = ["-map", "0:v", "-fps_mode", "passthrough", "-f", "framemd5", "pipe:1"];
        return (await ffmpeg.run(["-i", path, ...every])).stdout.toString();
      };
      expect(await frames(at(`${name}.copy`))).toBe(await frames(at(name)));
      const beepAt = async (path: string) => {
        const { stdout } = await ffmpeg.run(["-i", path, ...sound, "-f", "s16le", "pipe:1"]);
        const pcm = new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length / 2);
        return pcm.findIndex((v) => Math.abs(v) > 4000) / RATE;
      };
      expect(await beepAt(at(`${name}.copy`))).toBeCloseTo(await beepAt(at(name)), 2);
    },
    30_000,
  );

  it("hears a quiet voice whose two sides cancel each other out", async () => {
    const quiet = `aevalsrc='0.01*${VOICE}|-0.01*${VOICE}':s=${RATE}:d=6`;
    await services.ffmpeg.run(["-f", "lavfi", "-i", quiet, at("sides.flac")]);
    const { signal } = new AbortController();
    await cleanFile(services, at("sides.flac"), 6000, at("heard.flac"), { signal });
    const { lufs } = await services.ffmpeg.loudness(at("heard.flac"));
    expect(Math.abs(lufs + 16)).toBeLessThan(2);
  }, 30_000);

  it.each([
    ["ends early", "atrim=end=4", [1, 3], [9, 11]],
    ["starts late", "atrim=start=8", [9, 11], [1, 3]],
    ["has a hole", "aselect='lt(t,2)+gt(t,10)'", [10.5, 11.5], [4, 8]],
  ] as const)(
    "cleans sound that %s",
    async (name, only, loud, silent) => {
      const file = at(`${name.replace(" ", "-")}.mkv`);
      const picture = ["-f", "lavfi", "-i", "color=s=64x64:r=5:d=12"];
      const sound = ["-f", "lavfi", "-i", `aevalsrc='${VOICE}':s=${RATE}:d=12`];
      await services.ffmpeg.run([...picture, ...sound, "-af", only, "-c:a", "flac", file]);
      const { signal } = new AbortController();
      // Several parts have no sound at all.
      await removeNoise(services, file, 12_000, `${file}.flac`, { signal, partMs: 2500 });
      const after = await pcm(`${file}.flac`);
      expect(after.length / RATE).toBeCloseTo(12, 2);
      expect(level(after, loud[0], loud[1])).toBeGreaterThan(-40);
      expect(level(after, silent[0], silent[1])).toBeLessThan(-80);
    },
    30_000,
  );

  it.each([
    ["silence", "anullsrc=r=48000:d=2"],
    ["hiss", "anoisesrc=r=48000:d=8:a=0.05:color=pink"],
  ])(
    "says so when there is only %s",
    async (name, sound) => {
      await services.ffmpeg.run(["-f", "lavfi", "-i", sound, at(`${name}.wav`)]);
      const { signal } = new AbortController();
      const cleaning = cleanFile(services, at(`${name}.wav`), 2000, at("none.flac"), { signal });
      await expect(cleaning).rejects.toThrow("No voice was found");
    },
    30_000,
  );
});
