import { type Ffmpeg, seconds } from "./ffmpeg.ts";

/**
 * Where noise begins. Measured with 61 pieces of music, six voices, rain, traffic, a hum, and white,
 * pink, and brown noise. The nearest piece of music is given with each.
 */
/** How evenly the sound is spread over all pitches, from 0 to 1. Music: up to 0.51. */
const FLAT = 0.6;
/** How far the strongest pitch stands out from the others. Music: from 20. */
const CREST = 12;
/** How much the volume changes, in decibels. Less is a hum. Music: from 3.2. */
const RANGE_DB = 2;
/** Parts this far under the loud ones are pauses. */
const PAUSE_DB = 30;

const MEASURES = [
  "aresample=16000,aformat=channel_layouts=mono,highpass=f=100",
  "aspectralstats=win_size=2048:overlap=0:measure=flatness+crest",
  "astats=metadata=1:reset=1:length=0.128:measure_perchannel=none:measure_overall=RMS_level",
  "ametadata=print:file=-",
].join(",");

/** Whether a sound is noise, such as rain or a hum, and neither music nor somebody who speaks. */
export async function isNoise(
  ffmpeg: Ffmpeg,
  path: string,
  options: { signal: AbortSignal; timeoutMs?: number; fromMs?: number; lengthMs?: number },
): Promise<boolean> {
  const { fromMs = 0, lengthMs = 60_000, signal, timeoutMs } = options;
  const part = ["-ss", seconds(fromMs), "-t", seconds(lengthMs), "-i", path, "-map", "0:a:0"];
  const { stdout } = await ffmpeg.run([...part, "-af", MEASURES, "-f", "null", "-"], {
    ...{ signal, timeoutMs },
  });
  const text = stdout.toString();
  const all = (name: string) =>
    [...text.matchAll(new RegExp(`${name}=(\\S+)`, "g"))].map(([, value]) => Number(value));
  const levels = all("Overall\\.RMS_level");
  const loud = at(levels.filter(Number.isFinite), 0.95);
  const heard = (values: number[]) =>
    values.filter((v, i) => Number.isFinite(v) && levels[i]! > loud - PAUSE_DB);
  const heardLevels = heard(levels);
  if (!heardLevels.length) return false;
  return (
    at(heard(all("1\\.flatness")), 0.5) > FLAT ||
    at(heard(all("1\\.crest")), 0.5) < CREST ||
    at(heardLevels, 0.95) - at(heardLevels, 0.1) < RANGE_DB
  );
}

/** The value that this share of the others lies under. */
const at = (values: number[], share: number) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * share)]!;
