/** Mixes the sound of a scene as the export does, and measures it: tsx scripts/mix-scene.ts film.json out-folder [folder with voices] */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyProject, findSound } from "@picassio/core";
import { Film, planFilm } from "@picassio/scenes";
import { playRooms } from "@picassio/scenes/foley/rooms";
import { heardIn, playFoley } from "@picassio/scenes/foley/track";
import { playScore, RATE, type Sound, waveFile } from "@picassio/scenes/score";
import { Draft } from "../src/agent/draft.ts";
import type { Asset } from "../src/assets/service.ts";
import { Ffmpeg } from "../src/media/ffmpeg.ts";
import { finishSound, mixSound, type SourceFile } from "../src/media/mix.ts";
import { arrange } from "../src/scenes/place.ts";
import { levels } from "../src/scenes/voices.ts";

const [file, out, spoken = ""] = process.argv.slice(2) as [string, string, string?];
const { signal } = new AbortController();
const ffmpeg = new Ffmpeg({
  FFMPEG_PATH: process.env.FFMPEG_PATH ?? "ffmpeg",
  FFPROBE_PATH: process.env.FFPROBE_PATH ?? "ffprobe",
});
await mkdir(out, { recursive: true });
const film = Film.parse(JSON.parse(await readFile(file, "utf8")));

const sources: Record<string, SourceFile> = {};
const loudness: Record<string, number> = {};
const files = new Map<string, Asset>();
async function take(id: string, path: string): Promise<Asset> {
  const info = await ffmpeg.probe(path);
  sources[id] = { path, info };
  const { lufs } = await ffmpeg.loudness(path, { signal });
  if (Number.isFinite(lufs)) loudness[id] = lufs + (info.audio?.channels === 1 ? 3 : 0);
  const asset = {
    id,
    name: id,
    kind: "audio",
    durationMs: info.durationMs,
    hasAudio: true,
    width: null,
    height: null,
  };
  files.set(id, asset as Asset);
  return asset as Asset;
}

const voices: Record<string, { seconds: number; loud: string }> = {};
for (const { voice } of film.shots.flatMap((s) => s.says)) {
  const path = join(spoken, `${voice}.wav`);
  if (!voice || !existsSync(path)) continue;
  await take(voice, path);
  const args = ["-i", path, "-ac", "1", "-ar", "12000", "-f", "s16le", "pipe:1"];
  const loud = levels((await ffmpeg.run(args)).stdout);
  voices[voice] = { seconds: loud.length / 24, loud };
}
const { plan, problems } = planFilm(film, voices);
if (problems.length) console.log(problems.join("\n"));
for (const { sound } of plan.sound.noises)
  if (findSound(sound)) await take(sound, join(import.meta.dirname, `../library/${sound}.webm`));

/** Through the same file format as in the app. */
async function played(name: string, playing: Generator<undefined, Sound | undefined>) {
  const began = Date.now();
  let next = playing.next();
  while (!next.done) next = playing.next();
  if (!next.value) return;
  const [wave, path] = [join(out, `${name}.wav`), join(out, `${name}.m4a`)];
  await writeFile(wave, waveFile(next.value));
  console.log(`${name}: ${next.value[0].length / RATE}s, made in ${Date.now() - began} ms`);
  await ffmpeg.run(["-i", wave, "-c:a", "aac", "-b:a", "192k", path]);
  return take(name, path);
}
const music = await played("music", playScore(plan));
const contacts = await played("contacts", playFoley(plan));
const rooms = await played("rooms", playRooms(plan));

const draft = new Draft(emptyProject());
const picture = {
  id: "film",
  name: "film",
  kind: "video",
  durationMs: Math.round(plan.seconds * 1000),
  hasAudio: false,
  width: 1080,
  height: 1920,
};
arrange(draft, {
  ...{ asset: picture as Asset, plan, title: film.title, music, contacts, rooms },
  ...{ loudness, files, replaces: [] },
});
const { doc } = draft;
// The picture has no sound of its own.
sources.film = { path: "", info: { ...Object.values(sources)[0]!.info, audio: null } };
const range = { startMs: 0, durationMs: Math.round(plan.seconds * 1000), signal };
const raw = join(out, "raw.wav");
const mixed = await mixSound(ffmpeg, doc, sources, { ...range, to: raw });
const whole = join(out, "mix.wav");
await ffmpeg.run(["-i", raw, "-af", finishSound(mixed, 0, true), "-c:a", "pcm_s16le", whole]);
console.log("before it is made even", mixed, "after", await ffmpeg.loudness(whole, { signal }));
// Each part as it is heard in the mix, by itself.
for (const name of ["voice", "music", "contacts", "rooms"]) {
  const only = structuredClone(doc);
  for (const track of only.tracks)
    for (const clip of track.clips)
      if (clip.type === "audio")
        clip.muted = name === "voice" ? track.role !== "voice" : clip.assetId !== name;
  const path = join(out, `only-${name}.wav`);
  console.log(name, await mixSound(ffmpeg, only, sources, { ...range, to: path }));
}
await writeFile(join(out, "heard.json"), JSON.stringify(heardIn(plan), null, 1));
await writeFile(join(out, "plan.json"), JSON.stringify(plan));
