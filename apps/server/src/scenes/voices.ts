import { join } from "node:path";
import { FPS, type Span, type Voices, wordsIn } from "@picassio/scenes";
import type { Asset } from "../assets/service.ts";
import type { Services } from "../services.ts";
import { alignScript } from "../speech/words.ts";

const RATE = 12_000;
const EACH = RATE / FPS;
/** Below the first nothing is heard, and at the second a mouth is wide open. */
const QUIET_DB = -46;
const LOUD_DB = -13;

export interface Heard {
  voices: Voices;
  /** Of the whole file, in LUFS, by the id of the file. */
  loudness: Record<string, number>;
}

/** What was heard in files, which never change. */
const known = new Map<string, { voice: Voices[string]; lufs?: number }>();
const MOST_KNOWN = 2000;

/** Listens to the files that people in a scene speak with, so that mouths move with the sound. */
export async function listenTo(
  { ffmpeg, storage, assets }: Pick<Services, "ffmpeg" | "storage" | "assets">,
  files: Asset[],
  work: string,
  signal: AbortSignal,
  /** What is said in a file, by its id. */
  texts: Record<string, string> = {},
): Promise<Heard> {
  const heard: Heard = { voices: {}, loudness: {} };
  for (const asset of files) {
    const one = known.get(asset.id) ?? (await listen(asset));
    known.set(asset.id, one);
    if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!);
    const words = wordTimes(asset, texts[asset.id]);
    heard.voices[asset.id] = { ...one.voice, ...(words && { words }) };
    if (one.lufs !== undefined) heard.loudness[asset.id] = one.lufs;
  }
  return heard;

  async function listen(asset: Asset) {
    const path = join(work, `voice-${asset.id}`);
    await storage.getFile(assets.fileKey(asset, "original"), path, signal);
    const args = ["-i", path, "-map", "0:a:0", "-ac", "1", "-ar", String(RATE), "-f", "s16le"];
    const { stdout } = await ffmpeg.run([...args, "pipe:1"], { signal });
    const loud = levels(stdout);
    const lufs = await loudnessOf(ffmpeg, path, signal);
    // Silence, or too short to measure, is played as it is.
    return { voice: { seconds: loud.length / FPS, loud }, ...(Number.isFinite(lufs) && { lufs }) };
  }
}

/** When the words of a line are said, as the voice service told. Names that it misheard keep their place. */
export function wordTimes(
  { transcript }: Pick<Asset, "transcript">,
  text = "",
): Span[] | undefined {
  // A dash that stands alone belongs to the word before it.
  const words = wordsIn(text).map((word) => word.text.replace(/\s/g, ""));
  if (!transcript?.words.length || !words.length) return;
  return alignScript(transcript.words, words.join(" ")).map(({ startMs, endMs }) => [
    startMs / 1000,
    endMs / 1000,
  ]);
}

/** One channel is played on both sides, which is 3 dB louder than what the meter hears. */
export async function loudnessOf(ffmpeg: Services["ffmpeg"], path: string, signal: AbortSignal) {
  const [{ audio }, { lufs }] = await Promise.all([
    ffmpeg.probe(path, { signal }),
    ffmpeg.loudness(path, { signal }),
  ]);
  return audio?.channels === 1 ? lufs + 3 : lufs;
}

/** How loud sound is in each frame, from 0 to 9. Silence at its end is left out. */
export function levels(sound: Buffer): string {
  const count = Math.floor(sound.length / 2);
  let all = "";
  for (let at = 0; at < count; at += EACH) {
    const end = Math.min(count, at + EACH);
    let sum = 0;
    for (let i = at; i < end; i++) sum += (sound.readInt16LE(i * 2) / 32768) ** 2;
    const db = 10 * Math.log10(sum / (end - at) + 1e-9);
    all += Math.round(9 * Math.min(1, Math.max(0, (db - QUIET_DB) / (LOUD_DB - QUIET_DB))));
  }
  return all.replace(/0+$/, "") || "0";
}
