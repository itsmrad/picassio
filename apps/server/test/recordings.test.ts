import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { BEDS, KEPT, TAKES } from "@picassio/scenes/foley/takes";
import { expect, test } from "vitest";
import * as cut from "../scripts/recordings.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { FFMPEG, FFPROBE } from "./style/references.ts";

const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });
const FOLDER = join(import.meta.dirname, "../foley");
const RATE = 48_000;
async function read(name: string, channels: number) {
  const args = ["-i", join(FOLDER, `${name}.webm`), "-ac", `${channels}`, "-ar", `${RATE}`];
  const { stdout } = await ffmpeg.run([...args, "-f", "f32le", "pipe:1"]);
  return new Float32Array(new Uint8Array(stdout).buffer);
}
const loud = (wave: Float32Array) => Math.sqrt(wave.reduce((a, v) => a + v * v, 0) / wave.length);

/** These come slowly, as they do in life. */
const SOFT = ["creak", "rustle", "handle", "gulp"];

test("each take begins with its hit, and is as loud as the others of its kind", async () => {
  const all = await read("takes", 1);
  for (const [name, takes] of Object.entries(TAKES)) {
    const levels = takes.map(([from, count], n) => {
      const wave = all.subarray(from, from + count);
      const top = wave.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
      expect(top / KEPT, `${name} ${n} fits in the mix`).toBeLessThan(1.5);
      const first = wave.findIndex((v) => Math.abs(v) > top / 4) / RATE;
      if (!SOFT.includes(name)) expect(first, `${name} ${n} begins late`).toBeLessThan(0.014);
      // Nothing of the one before it, or of its own start, is lost or added.
      expect(loud(all.subarray(from - 4800, from - 240)), `${name} ${n}`).toBeLessThan(0.004);
      // What a phone cannot play does not count.
      const keep = 1 - Math.exp((-2 * Math.PI * 250) / RATE);
      let low = 0;
      const clear = wave.map((v) => {
        low += keep * (v - low);
        return v - low;
      });
      let most = 0;
      for (let i = 0; i + 1200 < count; i += 600)
        most = Math.max(most, loud(clear.subarray(i, i + 2400)));
      return 20 * Math.log10(most);
    });
    expect(Math.max(...levels) - Math.min(...levels), `${name} is uneven`).toBeLessThan(6);
  }
  // The most used ones have at least three.
  for (const name of ["step stone", "step wood", "step grass", "hit", "pop", "thump", "slam"])
    expect(TAKES[name]!.length, name).toBeGreaterThan(2);
}, 30_000);

test("a place goes round without a seam, and all places are as loud", async () => {
  for (const name of BEDS) {
    const wave = await read(name, 2);
    const left = wave.filter((_, i) => i % 2 === 0);
    expect(left.length / RATE, name).toBeCloseTo(16, 1);
    const level = 20 * Math.log10(loud(wave) / 0.06);
    expect(Math.abs(level), `${name} is ${level.toFixed(1)} dB off`).toBeLessThan(5);
    const steps = left.map((v, i) => Math.abs(v - (left[i - 1] ?? v)));
    const seam = Math.abs(left[0]! - left.at(-1)!);
    expect(seam, name).toBeLessThan(steps.reduce((a, v) => Math.max(a, v), 0) * 1.5);
  }
}, 60_000);

test("each file and each recording is written down with its licence", async () => {
  expect((await readdir(FOLDER)).filter((f) => f.endsWith(".webm")).sort()).toEqual(
    ["takes", ...BEDS].map((name) => `${name}.webm`).sort(),
  );
  const sources = await readFile(join(FOLDER, "SOURCES.md"), "utf8");
  const files = [...Object.values(cut.TAKES).flat(2), ...Object.values(cut.BEDS).flat()];
  for (const { file } of files) {
    const [folder, name] = file.split("/") as [string, string];
    const known = folder === "impact" || folder === "rpg" ? `\`${folder}/\`` : `\`${file}\``;
    expect(sources, `${name} has no source`).toContain(known);
  }
});
