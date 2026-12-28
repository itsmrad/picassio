import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { Ffmpeg } from "../../src/media/ffmpeg.ts";
import { analyse } from "../../src/style/analyse.ts";
import { findTempo, onsetCurve } from "../../src/style/measure/sound.ts";
import { FFMPEG, FFPROBE, makeReference, type Plan, random } from "./references.ts";

/** Things real videos do that have fooled the analyser. */

const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });
const plan: Plan = {
  ...{ width: 480, height: 270, fps: 30, look: "photo", grain: 4 },
  ...{ tint: { warmth: 0.1, saturation: 0.8 }, shots: [] },
};
const X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-an"];
let dir: string;
let scenes: string[];
let wide: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "picassio-hard-"));
  [wide, ...scenes] = await Promise.all([
    makeReference(dir, "wide", { ...plan, width: 2400, shots: [{ seconds: 0.1, scene: 70 }] }),
    ...[71, 72, 73].map((scene) =>
      makeReference(dir, `scene${scene}`, { ...plan, shots: [{ seconds: 3, scene }] }),
    ),
  ]);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const measured = async (path: string) => {
  const { shots, measures } = await analyse(path, { ffmpeg });
  return { opens: shots.map((s) => s.opensWith), shots, value: (k: string) => values(measures)[k] };
};
const values = (measures: object) =>
  Object.fromEntries(Object.entries(measures).map(([k, m]) => [k, m.value]));

/** Turns the camera over a wide picture, at this many picture widths a second. */
async function pan(name: string, speed: number, crop = "480:270") {
  const path = join(dir, `${name}.mp4`);
  const width = Number(crop.split(":")[0]);
  const back = `abs(mod(t*${speed * width}\\,2*(iw-${width}))-(iw-${width}))`;
  await ffmpeg.run([
    ...["-stream_loop", "-1", "-t", "6", "-i", wide],
    ...["-vf", `select=1,setpts=N/30/TB,crop=${crop}:'${back}':0`, "-r", "30", "-t", "6"],
    ...[...X264, path],
  ]);
  return path;
}
/** Joins the three scenes with one of FFmpeg's own transitions. */
async function joined(kind: string, seconds: number) {
  const path = join(dir, `${kind}-${seconds}.mp4`);
  const step = 3 - seconds;
  const fade = (n: number) => `xfade=transition=${kind}:duration=${seconds}:offset=${step * n}`;
  await ffmpeg.run([
    ...scenes.flatMap((s) => ["-i", s]),
    ...["-filter_complex", `[0:v][1:v]${fade(1)}[a];[a][2:v]${fade(2)}`, ...X264, path],
  ]);
  return path;
}

test.each([
  ["a fast pan", 0.55, "480:270"],
  ["a slow pan", 0.2, "480:270"],
  ["a pan in a tall picture", 0.25, "152:270"],
  ["a fast pan in a tall picture", 0.8, "152:270"],
])(
  "%s is one shot",
  async (name, speed, crop) => {
    expect((await measured(await pan(name.replaceAll(" ", "-"), speed, crop))).opens).toEqual([
      "start",
    ]);
  },
  60_000,
);

test.each([
  ["fadewhite", 0.6, "fadeWhite"],
  ["fadewhite", 0.4, "fadeWhite"],
  ["fadeblack", 1, "fadeBlack"],
  ["fadeblack", 0.7, "fadeBlack"],
  ["fadeblack", 0.4, "fadeBlack"],
  ["hblur", 0.6, "blur"],
  ["hblur", 0.5, "blur"],
  ["slideleft", 0.5, "slideLeft"],
  ["fade", 0.6, "crossfade"],
])(
  "%s of %s s is one change, not two",
  async (kind, seconds, name) => {
    const { opens, value } = await measured(await joined(kind, seconds));
    expect(opens).toEqual(["start", name, name]);
    expect(Math.abs((value("cuts.transitionMs") as number) - seconds * 1000)).toBeLessThan(350);
  },
  60_000,
);

test("fading in at the start and out at the end is no change of shot", async () => {
  const path = join(dir, "fades.mp4");
  const fades = "fade=t=in:st=0:d=0.5,fade=t=out:st=2.4:d=0.6";
  await ffmpeg.run(["-i", scenes[0]!, "-vf", fades, ...X264, path]);
  expect((await measured(path)).opens).toEqual(["start"]);
}, 60_000);

test("a slow zoom is measured at its real speed", async () => {
  const path = await makeReference(dir, "slow", {
    ...{ ...plan, shots: [{ seconds: 4, scene: 76, drift: 5 }] },
  });
  expect((await measured(path)).value("zoom.drift")).toBeCloseTo(5, 0);
}, 60_000);

test("filmed snow without colour is not taken for a drawing", async () => {
  const path = join(dir, "snow.mp4");
  const snow = "hue=s=0,lutyuv=y='if(gt(val,120),235,val)'";
  await ffmpeg.run(["-i", scenes[1]!, "-vf", snow, ...X264, path]);
  expect((await measured(path)).value("look.kind")).toBe("filmed");
}, 60_000);

test("lettering counts when it lies over the picture, not when it is part of the scene", async () => {
  const signs = ["OPEN TODAY", "FRESH BREAD", "MIND THE STEP", "NO BIKES", "WAY OUT"];
  const cues = signs.map((sign, n) => ({
    ...{ words: sign.split(" "), startMs: n * 1000 + 100, endMs: n * 1000 + 1000 },
  }));
  const captions = { cues, y: 0.6, size: 0.12, color: "#ffffff" };
  const shots = [{ seconds: 5, scene: 77 }];
  const over = await makeReference(dir, "over", { ...plan, shots, captions });
  const inside = join(dir, "inside.mp4");
  // A hand-held camera: the whole picture sways a little, and its lettering with it.
  const sway = "crop=440:248:'20+9*sin(t*4)':'11+6*sin(t*5.3)'";
  await ffmpeg.run(["-i", over, "-vf", sway, ...X264, inside]);
  const [laidOver, filmed] = [await measured(over), await measured(inside)];
  expect(laidOver.value("captions.on")).toBe(true);
  expect(filmed.value("captions.on")).toBe(false);
  expect(filmed.value("text.perMin")).toBe(0);
}, 60_000);

test("a quick zoom is measured to its end", async () => {
  const path = await makeReference(dir, "quick", {
    ...{ ...plan, grain: 0 },
    shots: [{ seconds: 3, scene: 74, quickZoom: { scale: 1.4, atMs: 1200, lengthMs: 300 } }],
  });
  const { value } = await measured(path);
  expect(Math.abs((value("zoom.punchScale") as number) - 1.4)).toBeLessThan(0.05);
}, 60_000);

test("bright HDR video gets the colours a person sees", async () => {
  const strong = { warmth: 0.4, saturation: 1.6 };
  const shots = [{ seconds: 1.5, scene: 75 }];
  const plain = await makeReference(dir, "strong", { ...plan, tint: strong, shots });
  const hlg = join(dir, "hlg.mp4");
  const label = ["-colorspace", "bt2020nc", "-color_primaries", "bt2020"];
  await ffmpeg.run([
    ...["-i", plain, "-an", "-vf"],
    "setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709:range=tv," +
      "zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le",
    ...["-c:v", "libx264", "-crf", "14", ...label, "-color_trc", "arib-std-b67", hlg],
  ]);
  const [sdr, hdr] = await Promise.all([measured(plain), measured(hlg)]);
  for (const key of ["color.saturation", "color.contrast", "color.brightness"]) {
    const apart = (sdr.value(key) as number) - (hdr.value(key) as number);
    expect(Math.abs(apart), key).toBeLessThan(0.05);
  }
}, 60_000);

/** Drum hits on sixteenths of a bar: a kick, a snare, and a hi-hat. */
function drums(bpm: number, kick: number[], snare: number[], hat: number[], seconds = 20) {
  const rate = 22_050;
  const out = new Float32Array(rate * seconds);
  const next = random(5);
  const sixteenth = 15 / bpm;
  for (let n = 0; n * sixteenth < seconds; n++) {
    const from = Math.round(n * sixteenth * rate);
    const play = (length: number, sound: (t: number) => number) => {
      for (let i = 0; i < length * rate && from + i < out.length; i++)
        out[from + i]! += sound(i / rate);
    };
    const at = n % 16;
    if (kick.includes(at)) play(0.2, (t) => Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 18));
    if (snare.includes(at)) play(0.15, (t) => (next() - 0.5) * Math.exp(-t * 25) * 0.9);
    if (hat.includes(at)) play(0.05, (t) => (next() - 0.5) * Math.exp(-t * 90) * 0.5);
  }
  return out;
}
const every = (step: number, from = 0) =>
  Array.from({ length: 16 / step }, (_, i) => from + i * step);
const PATTERNS: Array<[string, number[], number[], number[]]> = [
  ["kick and hat", every(4), [], every(2)],
  ["off-beat hat", every(4), [4, 12], every(4, 2)],
  ["sparse", [0, 10], [4, 12], every(2)],
  ["broken", [0, 6, 10], [4, 12], every(2)],
  ["half-time", [0, 6], [8], every(1)],
];
test.each(PATTERNS)("finds the tempo of %s drums", async (_, ...parts) => {
  for (const bpm of [80, 90, 100, 110, 120, 128, 130, 140, 150, 160, 174]) {
    const found = (await findTempo(await onsetCurve(drums(bpm, ...parts))))!;
    // Half or double is the same music, counted every second beat or twice a beat.
    const right = [bpm, bpm / 2, bpm * 2];
    const near = right.some((b) => Math.abs(found.bpm - b) < 1.5);
    expect(near, `${bpm} read as ${found.bpm}`).toBe(true);
  }
});
