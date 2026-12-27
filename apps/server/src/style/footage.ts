import type { TranscriptWord } from "../db/schema.ts";
import type { Ffmpeg } from "../media/ffmpeg.ts";
import type { PictureLook } from "./grade.ts";
import { readColor } from "./measure/color.ts";
import { grainIn } from "./measure/drawing.ts";
import { median } from "./measure/numbers.ts";
import { decode, findBeats, usualLevel } from "./measure/sound.ts";
import { takeStills } from "./measure/stills.ts";

/** What applying a style needs to know about a person's own footage and sound. */
export interface Footage {
  look: PictureLook | null;
  /** Level of the voice, or of all sound when nobody speaks. */
  levelDb: number | null;
  /** Times of the beats in the file, for music. */
  beats: number[];
}

const STILLS = 8;

export async function measureFootage(
  ffmpeg: Ffmpeg,
  path: string,
  words: TranscriptWord[] | null,
  signal?: AbortSignal,
): Promise<Footage> {
  const { video, audio, durationMs } = await ffmpeg.probe(path, { signal });
  const seeing = async (): Promise<PictureLook | null> => {
    if (!video) return null;
    const lengthMs = durationMs ?? 0;
    const times = Array.from({ length: lengthMs < 200 ? 1 : STILLS }, (_, i) =>
      Math.floor(((i + 0.5) / STILLS) * lengthMs),
    );
    const stills = await takeStills(
      ffmpeg,
      path,
      { ...video, durationMs: lengthMs },
      times,
      signal,
    );
    if (!stills.length) return null;
    const color = readColor(stills, stills[0]!.size);
    return { ...color, grain: median(stills.map(grainIn)) };
  };
  const hearing = async () => {
    if (!audio) return { levelDb: null, beats: [] };
    const samples = await decode(ffmpeg, path, signal);
    return { levelDb: usualLevel(samples, words), beats: await findBeats(samples) };
  };
  const [look, heard] = await Promise.all([seeing(), hearing()]);
  return { look, ...heard };
}
