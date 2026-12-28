/** Mixes the sound of a scene as the export does, and measures it: tsx scripts/mix-scene.ts film.json out-folder [folder with voices]. Beside v1.wav, v1.json can hold the times of its words: [[0.1, 0.4], ...] */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyProject, findSound } from "@picassio/core";
import { Film, type FilmInput, planFilm, type Voices } from "@picassio/scenes";
import { playRooms } from "@picassio/scenes/foley/rooms";
import { MADE } from "@picassio/scenes/foley/sounds";
import { heardIn, playFoley } from "@picassio/scenes/foley/track";
import { playScore, type Sound, waveFile } from "@picassio/scenes/score";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { Ffmpeg, type Loudness } from "../src/media/ffmpeg.ts";
import { finishSound, mixSound, type SourceFile } from "../src/media/mix.ts";
import { arrange } from "../src/scenes/place.ts";
import { bedsIn, recordedTakes } from "../src/scenes/recordings.ts";
import { levels, loudnessOf } from "../src/scenes/voices.ts";

export const PARTS = ["voice", "music", "contacts", "rooms"] as const;

/** Writes `mix.wav`, and each part as it is heard in it, such as `voice.wav`. */
export async function mixScene(ffmpeg: Ffmpeg, input: FilmInput, out: string, spoken: string) {
  const { signal } = new AbortController();
  await mkdir(out, { recursive: true });
  const film = Film.parse(input);
  const sources: Record<string, SourceFile> = {};
  const loudness: Record<string, number> = {};
  const files = new Map<string, Asset>();
  const take = async (id: string, path: string) => {
    const info = await ffmpeg.probe(path);
    sources[id] = { path, info };
    const lufs = await loudnessOf(ffmpeg, path, signal);
    if (Number.isFinite(lufs)) loudness[id] = lufs;
    const asset = { id, name: id, kind: "audio", durationMs: info.durationMs, hasAudio: true };
    files.set(id, { ...asset, width: null, height: null } as Asset);
    return files.get(id)!;
  };

  const voices: Voices = {};
  for (const { voice } of [...(film.narration ?? []), ...film.shots.flatMap((s) => s.says)]) {
    const path = join(spoken, `${voice}.wav`);
    if (!voice || !existsSync(path)) continue;
    const times = join(spoken, `${voice}.json`);
    const words = existsSync(times) ? JSON.parse(await readFile(times, "utf8")) : undefined;
    await take(voice, path);
    const args = ["-i", path, "-ac", "1", "-ar", "12000", "-f", "s16le", "pipe:1"];
    const loud = levels((await ffmpeg.run(args)).stdout);
    voices[voice] = { seconds: loud.length / 24, loud, ...(words && { words }) };
  }
  const { plan, problems } = planFilm(film, voices);
  if (problems.length) throw new Error(problems.join("\n"));
  for (const { sound } of plan.sound.noises)
    if (findSound(sound) && !Object.hasOwn(MADE, sound))
      await take(sound, join(import.meta.dirname, `../library/${sound}.webm`));

  /** Through the same file format as in the app. */
  const played = async (name: string, playing: Generator<undefined, Sound | undefined>) => {
    let next = playing.next();
    while (!next.done) next = playing.next();
    if (!next.value) return;
    const [wave, path] = [join(out, `made-${name}.wav`), join(out, `made-${name}.m4a`)];
    await writeFile(wave, waveFile(next.value));
    await ffmpeg.run(["-i", wave, "-c:a", "aac", "-b:a", "192k", path]);
    return take(name, path);
  };
  const music = await played("music", playScore(plan));
  const contacts = await played("contacts", playFoley(plan, await recordedTakes(ffmpeg)));
  const rooms = await played("rooms", playRooms(plan, await bedsIn(ffmpeg, plan)));

  const draft = new Draft(emptyProject());
  const durationMs = Math.round(plan.seconds * 1000);
  const picture = { id: "film", name: "film", kind: "video", durationMs, hasAudio: false };
  arrange(draft, {
    ...{ asset: { ...picture, width: 1080, height: 1920 } as Asset, plan, title: film.title },
    ...{ music, contacts, rooms, loudness, files, replaces: [] },
  });
  const { doc } = draft;
  // The picture has no sound of its own.
  sources.film = { path: "", info: { ...Object.values(sources)[0]!.info, audio: null } };
  const range = { startMs: 0, durationMs, signal };
  const [raw, whole] = [join(out, "raw.wav"), join(out, "mix.wav")];
  const before = await mixSound(ffmpeg, doc, sources, { ...range, to: raw });
  const loud = await finishSound(ffmpeg, raw, before, { masterDb: 0, normalise: true });
  await ffmpeg.run(["-i", raw, "-af", loud, "-c:a", "pcm_s16le", whole]);
  const measured: Record<string, Loudness> = { before, mix: await ffmpeg.loudness(whole) };
  for (const name of PARTS) {
    const only = structuredClone(doc);
    for (const track of only.tracks)
      for (const clip of track.clips)
        if (clip.type === "audio")
          clip.muted = name === "voice" ? track.role !== "voice" : clip.assetId !== name;
    const to = join(out, `${name}.wav`);
    measured[name] = await mixSound(ffmpeg, only, sources, { ...range, to });
  }
  return { plan, heard: heardIn(plan), measured };
}

if (process.argv[1] === import.meta.filename) {
  const [file, out, spoken = ""] = process.argv.slice(2) as [string, string, string?];
  const ffmpeg = new Ffmpeg({
    FFMPEG_PATH: process.env.FFMPEG_PATH ?? "ffmpeg",
    FFPROBE_PATH: process.env.FFPROBE_PATH ?? "ffprobe",
  });
  const film = JSON.parse(await readFile(file, "utf8"));
  const { heard, measured } = await mixScene(ffmpeg, film, out, spoken);
  console.table(measured);
  for (const { at, sound, stuff, why } of heard) console.log(at.toFixed(3), sound, stuff, why);
}
