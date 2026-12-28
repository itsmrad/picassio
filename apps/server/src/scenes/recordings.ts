import { join } from "node:path";
import type { FilmPlan } from "@picassio/scenes";
import { type Bed, type Beds, bedsOf } from "@picassio/scenes/foley/beds";
import { Recorded } from "@picassio/scenes/foley/recorded";
import type { Ffmpeg } from "../media/ffmpeg.ts";

/** The recorded sounds that come with the app. Where they are from is in `foley/SOURCES.md`. */
const FOLDER = join(import.meta.dirname, "../../foley");

async function read(ffmpeg: Ffmpeg, name: string, channels: number) {
  const args = ["-i", join(FOLDER, `${name}.webm`), "-ac", `${channels}`, "-ar", "48000"];
  const { stdout } = await ffmpeg.run([...args, "-f", "f32le", "pipe:1"]);
  return new Float32Array(new Uint8Array(stdout).buffer);
}

/** All takes together are 16 MB, so they are read once. */
let takes: Promise<Float32Array> | undefined;
export async function recordedTakes(ffmpeg: Ffmpeg) {
  takes ??= read(ffmpeg, "takes", 1).catch((error) => {
    takes = undefined;
    throw error;
  });
  return new Recorded(await takes);
}

/** The recordings of the places that a film shows. */
export async function bedsIn(ffmpeg: Ffmpeg, { shots }: Pick<FilmPlan, "shots">): Promise<Beds> {
  const names = new Set(shots.flatMap((shot) => Object.keys(bedsOf(shot)) as Bed[]));
  const beds: Beds = {};
  for (const name of names) {
    const both = await read(ffmpeg, name, 2);
    const side = (n: number) =>
      Float32Array.from({ length: both.length / 2 }, (_, i) => both[i * 2 + n]!);
    beds[name] = [side(0), side(1)];
  }
  return beds;
}
