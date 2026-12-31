import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { finishSound } from "../src/media/mix.ts";
import { FFMPEG, FFPROBE } from "./style/references.ts";

/** How loud a finished video is, whatever is heard in it. Measured with real FFmpeg on real files. */
const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });
const work = mkdtempSync(join(tmpdir(), "picassio-test-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Like a voice: 110 or so short pulses a second, in syllables. The faster they fade, the sharper. */
const voice = (fade: number, loud = 0.9) =>
  `${loud}*exp(-${fade}*mod(t,1/100))*sin(2*PI*900*t)*pow(max(0,sin(PI*3.1*t)),4)`;
const KINDS = {
  "a sharp voice": voice(300),
  "a quiet, sharp voice": voice(300, 0.08),
  "a voice with loud hits": `${voice(60, 0.2)}+0.8*exp(-40*mod(t,1.3))*sin(2*PI*180*t)`,
  "an even tone": "0.05*sin(2*PI*440*t)",
  "sound that is too loud": "1.4*sin(2*PI*300*t)*pow(sin(PI*3*t),2)",
};

test.each(Object.entries(KINDS))("%s comes out at -14 LUFS", async (name, wave) => {
  const [mix, out] = [join(work, `${name}.wav`), join(work, `${name}.m4a`)];
  const source = `aevalsrc='${wave}':d=6:s=48000:c=mono`;
  const args = ["-f", "lavfi", "-i", source, "-ac", "2", "-c:a", "pcm_f32le", mix];
  await ffmpeg.run(args);
  const options = { masterDb: 0, normalise: true };
  const filters = await finishSound(ffmpeg, mix, await ffmpeg.loudness(mix), options);
  await ffmpeg.run(["-i", mix, "-af", filters, "-c:a", "aac", "-b:a", "192k", out]);
  const { lufs, truePeakDb } = await ffmpeg.loudness(out);
  expect(Math.abs(lufs + 14), `${lufs} LUFS`).toBeLessThan(0.5);
  expect(truePeakDb).toBeLessThan(-1);
});

test("the volume of the project still counts, and loudness that nobody asked for is left alone", async () => {
  const mix = join(work, "own.wav");
  const source = `aevalsrc='${voice(300)}':d=6:s=48000:c=mono`;
  await ffmpeg.run(["-f", "lavfi", "-i", source, "-ac", "2", "-c:a", "pcm_f32le", mix]);
  const before = await ffmpeg.loudness(mix);
  const heard = async (masterDb: number, normalise: boolean) => {
    const out = join(work, `own${masterDb}${normalise}.wav`);
    const filters = await finishSound(ffmpeg, mix, before, { masterDb, normalise });
    await ffmpeg.run(["-i", mix, "-af", filters, out]);
    return (await ffmpeg.loudness(out)).lufs;
  };
  expect(await heard(-4, true)).toBeCloseTo(-18, 0);
  expect(await heard(-4, false)).toBeCloseTo(before.lufs - 4, 0);
});
