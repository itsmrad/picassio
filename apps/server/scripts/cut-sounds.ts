/**
 * Cuts the recorded sounds of the scenes out of the recordings they come from:
 * tsx scripts/cut-sounds.ts folder-with-recordings
 * It writes `foley/` and `packages/scenes/src/foley/takes.ts`. Where to get each recording, and its
 * licence, is in `foley/SOURCES.md`.
 * Then `npx biome check --write packages/scenes/src/foley/takes.ts`.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Stuff } from "@picassio/scenes/foley/make";
import { KINDS, make, type SoundName } from "@picassio/scenes/foley/sounds";
import { waveFile } from "@picassio/scenes/score";
import { seeded } from "@picassio/scenes/sums";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { BEDS, type Part, TAKES } from "./recordings.ts";

const RATE = 48_000;
const OUT = join(import.meta.dirname, "../foley");
const INDEX = join(import.meta.dirname, "../../../packages/scenes/src/foley/takes.ts");
/** Silence between two takes in their file, in seconds. */
const APART = 0.25;
/** A take is kept this much quieter, so that one with a sharp start fits in its file. */
const KEPT = 0.5;
const BED_SECONDS = 16;
/** The end of a bed goes over into its start for this long, so that it can go round. */
const JOIN = 2;

const ffmpeg = new Ffmpeg({
  FFMPEG_PATH: process.env.FFMPEG_PATH ?? "ffmpeg",
  FFPROBE_PATH: process.env.FFPROBE_PATH ?? "ffprobe",
});
const folder = process.argv[2]!;

async function read(file: string, from: number, seconds: number, channels: 1 | 2, filter: string) {
  const args = ["-ss", `${Math.max(0, from)}`, "-t", `${seconds}`, "-i", join(folder, file)];
  args.push("-af", filter, "-ac", `${channels}`, "-ar", `${RATE}`, "-f", "f32le", "pipe:1");
  const { stdout } = await ffmpeg.run(args);
  return new Float32Array(new Uint8Array(stdout).buffer);
}

const top = (wave: Float32Array, from = 0, to = wave.length) => {
  let most = 0;
  for (let i = Math.max(0, from); i < Math.min(to, wave.length); i++)
    most = Math.max(most, Math.abs(wave[i]!));
  return most;
};

/** How loud its loudest 50 ms are. What a phone cannot play does not count. */
function loudest(wave: Float32Array) {
  const keep = 1 - Math.exp((-2 * Math.PI * 250) / RATE);
  let [low, sum, most] = [0, 0, 0];
  const long = RATE * 0.05;
  const squares = new Float32Array(wave.length);
  for (let i = 0; i < wave.length; i++) {
    low += keep * (wave[i]! - low);
    squares[i] = (wave[i]! - low) ** 2;
    sum += squares[i]! - (i >= long ? squares[i - long]! : 0);
    most = Math.max(most, sum);
  }
  return Math.sqrt(most / long);
}

/** From the start of the hit, found in the recording, to where it ends or is lost in the room. */
async function cut({ file, at, long, late = 0, db = 0 }: Part) {
  const lead = Math.min(at, 0.06);
  const all = await read(file, at - lead, long + lead, 1, "highpass=f=55");
  const most = top(all, 0, (lead + 0.12) * RATE);
  let start = 0;
  while (start < all.length && Math.abs(all[start]!) < most * 0.12) start++;
  // A little before it, so that its first edge is whole.
  start = Math.max(0, start - RATE * 0.002);
  const wave = all.slice(start);
  // Where it has gone 45 dB down it is over.
  let end = wave.length;
  while (end > RATE * 0.05 && Math.abs(wave[end - 1]!) < most * 0.0056) end--;
  const whole = top(wave, 0, end);
  const done = new Float32Array(Math.round(late * RATE) + end);
  const soft = Math.min(end / 3, RATE * 0.06);
  for (let i = 0; i < end; i++)
    done[i + Math.round(late * RATE)] =
      (wave[i]! / whole) * 10 ** (db / 20) * Math.min(1, i / 48, (end - i) / soft);
  return done;
}

async function take(parts: Part[], as: string) {
  const cuts = await Promise.all(parts.map(cut));
  const wave = new Float32Array(Math.max(...cuts.map((c) => c.length)));
  for (const one of cuts) for (const [i, v] of one.entries()) wave[i]! += v;
  // As loud as the drawn sound was, so that the mix stays as it was measured.
  const [name, stuff = "wood"] = as.split(" ") as [SoundName, Stuff?];
  const drawn = [1, 2, 3, 4].map((seed) => {
    return loudest(make(name, seeded(`${seed}`), { stuff, seconds: 0.6 }));
  });
  const wanted = (drawn.reduce((a, b) => a + b, 0) / drawn.length) * KEPT;
  const gain = Math.min(wanted / loudest(wave), 0.7 / top(wave));
  return wave.map((v) => v * gain);
}

async function bed(parts: Part[]) {
  const count = Math.round((BED_SECONDS + JOIN) * RATE);
  const sum = new Float32Array(count * 2);
  for (const { file, at, db = 0, below = 9000 } of parts) {
    const filter = `highpass=f=70,lowpass=f=${below}`;
    const wave = await read(file, at, BED_SECONDS + JOIN, 2, filter);
    let square = 0;
    for (const v of wave) square += v * v;
    const gain = (0.06 / Math.sqrt(square / wave.length)) * 10 ** (db / 20);
    for (let i = 0; i < sum.length; i++) sum[i]! += (wave[i] ?? 0) * gain;
  }
  const long = Math.round(BED_SECONDS * RATE);
  const [left, right] = [new Float32Array(long), new Float32Array(long)];
  for (const [side, into] of [left, right].entries())
    for (let i = 0; i < long; i++) {
      const k = Math.min(1, i / (JOIN * RATE));
      const over = k < 1 ? sum[(i + long) * 2 + side]! * Math.cos((k * Math.PI) / 2) : 0;
      into[i] = sum[i * 2 + side]! * Math.sin((k * Math.PI) / 2) + over;
    }
  return [left, right] as [Float32Array, Float32Array];
}

const work = await mkdtemp(join(tmpdir(), "cut-sounds-"));
await mkdir(OUT, { recursive: true });
async function keep(name: string, sound: [Float32Array, Float32Array], codec: string[]) {
  const wave = join(work, `${name}.wav`);
  await writeFile(wave, waveFile(sound));
  await ffmpeg.run(["-y", "-i", wave, "-c:a", "libopus", ...codec, join(OUT, `${name}.webm`)]);
}

const index: Record<string, [number, number][]> = {};
const waves: Float32Array[] = [];
let at = APART;
for (const [as, all] of Object.entries(TAKES)) {
  if (!Object.hasOwn(KINDS, as.split(" ")[0]!)) throw new Error(`There is no sound ${as}.`);
  for (const wave of await Promise.all(all.map((parts) => take(parts, as)))) {
    const seconds = wave.length / RATE;
    index[as] = index[as] ?? [];
    index[as].push([Math.round(at * RATE), wave.length]);
    waves.push(new Float32Array(Math.round(at * RATE)), wave);
    at += seconds + APART;
  }
}
const whole = new Float32Array(Math.ceil(at * RATE));
for (let i = 0; i < waves.length; i += 2) whole.set(waves[i + 1]!, waves[i]!.length);
await keep("takes", [whole, whole], ["-ac", "1", "-b:a", "80k"]);
for (const [name, parts] of Object.entries(BEDS))
  await keep(name, await bed(parts), ["-b:a", "56k"]);
await rm(work, { recursive: true });
await writeFile(
  INDEX,
  `// Written by apps/server/scripts/cut-sounds.ts. Do not change it by hand.

/** Where each recorded take begins in \`takes.webm\` and how long it is, in samples. */
export const TAKES: Record<string, [from: number, count: number][]> = ${JSON.stringify(index)};
/** They are kept this much quieter than they are played. */
export const KEPT = ${KEPT};
/** The places that were recorded, each in a file that can go round. */
export const BEDS = ${JSON.stringify(Object.keys(BEDS))} as const;
`,
);
console.log(`${waves.length / 2} takes in ${at.toFixed(1)} s, ${Object.keys(BEDS).length} beds`);
