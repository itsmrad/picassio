import { join } from "node:path";
import {
  type Clip,
  emptyProject,
  type ProjectDoc,
  spokenWords,
  Track,
  type TranscriptWord,
} from "@picassio/core";
import { Ffmpeg } from "../../src/media/ffmpeg.ts";
import { type Analysis, analyse } from "../../src/style/analyse.ts";
import { planStyle, type StyleContext } from "../../src/style/apply.ts";
import { type Distance, distance } from "../../src/style/distance.ts";
import type { Measures, StyleValues } from "../../src/style/fields.ts";
import { measureFootage } from "../../src/style/footage.ts";
import type { PartReport } from "../../src/style/parts.ts";
import { effective, usable } from "../../src/style/service.ts";
import { film } from "./film.ts";
import { CALM, FFMPEG, FFPROBE, makeReference, type Plan } from "./references.ts";

/** Edits the same footage in a style, films it with and without, and measures both. */

export const ffmpeg = new Ffmpeg({ FFMPEG_PATH: FFMPEG, FFPROBE_PATH: FFPROBE });

export const valuesOf = (analysis: Analysis): StyleValues =>
  Object.fromEntries(
    Object.entries(analysis.measures).map(([key, m]) => [key, m.value]),
  ) as StyleValues;

export interface Footage {
  files: Map<string, string>;
  transcripts: Map<string, TranscriptWord[]>;
  /** What a person starts with: clips in a row, music, and nothing else done. */
  doc: ProjectDoc;
}

export interface Proof {
  before: Distance;
  after: Distance;
  /** What was measured in each result. */
  beforeValues: StyleValues;
  afterValues: StyleValues;
  beforeShots: Analysis["shots"];
  afterShots: Analysis["shots"];
  beforePath: string;
  afterPath: string;
  notes: string[];
  parts: PartReport[];
}

export async function prove(
  dir: string,
  name: string,
  measures: Measures,
  footage: Footage,
): Promise<Proof> {
  const { doc, files, transcripts } = footage;
  const context: Required<Pick<StyleContext, "transcripts" | "looks" | "levels" | "beats">> = {
    transcripts,
    looks: new Map(),
    levels: new Map(),
    beats: new Map(),
  };
  await Promise.all(
    [...files].map(async ([id, path]) => {
      const { look, levelDb, beats } = await measureFootage(
        ffmpeg,
        path,
        transcripts.get(id) ?? null,
      );
      if (doc.assets[id]?.kind === "audio") context.beats.set(id, beats);
      if (look) context.looks.set(id, look);
      if (levelDb !== null) context.levels.set(id, levelDb);
    }),
  );
  const { values: sure, guesses } = usable({ preset: null, chosen: {}, measured: measures });
  const style = effective({ preset: null, chosen: {}, measured: measures });
  const styled = planStyle(doc, sure, { ...context, guesses });
  const watch = async (which: ProjectDoc, label: string) => {
    const path = await film(which, files, join(dir, `${name}-${label}.mp4`));
    const words = spokenWords(which, transcripts);
    const transcribe = words.length ? async () => words : undefined;
    const analysis = await analyse(path, { ffmpeg, transcribe });
    const values = valuesOf(analysis);
    return { path, values, shots: analysis.shots, result: distance(style, values) };
  };
  const [before, after] = await Promise.all([watch(doc, "before"), watch(styled.doc, "after")]);
  return {
    before: before.result,
    after: after.result,
    beforeValues: before.values,
    afterValues: after.values,
    beforeShots: before.shots,
    afterShots: after.shots,
    beforePath: before.path,
    afterPath: after.path,
    ...{ notes: styled.notes, parts: styled.parts },
  };
}

/** A take of somebody talking with long pauses, three other shots, and music that is too loud. */
export async function plainFootage(
  dir: string,
  canvas: { width: number; height: number; fps: 24 | 30 },
): Promise<Footage> {
  const phrase = "so this is what I do every single morning when I wake up".split(" ");
  const words: TranscriptWord[] = [];
  const speech: Array<[number, number]> = [];
  for (let at = 500; at < 16_000; ) {
    const from = at;
    for (const text of phrase.slice(0, 6 + (words.length % 5))) {
      words.push({ text, startMs: at, endMs: at + 290 });
      at += 300;
    }
    speech.push([from, at - 10]);
    at += speech.length % 2 ? 900 : 1600;
  }
  const plain: Plan = {
    ...{ ...canvas, height: Math.min(canvas.height, 480), width: canvas.width, look: "photo" },
    tint: { warmth: 0.05, saturation: 0.6 },
    shots: [],
  };
  const size =
    canvas.height > canvas.width ? { width: 270, height: 480 } : { width: 480, height: 270 };
  const make = (id: string, plan: Partial<Plan>) =>
    makeReference(dir, id, { ...plain, ...size, ...plan });
  const [talk, broll, song] = await Promise.all([
    make("talk", { shots: [{ seconds: 18, scene: 100 }], speech }),
    make("broll", { shots: [101, 102, 103].map((scene) => ({ seconds: 5, scene })) }),
    make("song", {
      shots: [{ seconds: 30, scene: 1 }],
      music: CALM.music && { bpm: 100, db: -14 },
    }),
  ]);
  const asset = (id: string, kind: "video" | "audio", durationMs: number) => ({
    ...{ id, kind, name: id, durationMs, hasAudio: true, ...size },
  });
  const video = (id: string, assetId: string, startMs: number, durationMs: number, inMs = 0) => ({
    ...{ type: "video", id, assetId, startMs, durationMs, inMs },
    transform: { fit: "cover" },
  });
  const doc = emptyProject(canvas);
  doc.assets = {
    talk: asset("talk", "video", 18_000),
    broll: asset("broll", "video", 15_000),
    song: asset("song", "audio", 30_000),
  };
  put(doc, "main", [
    video("a", "talk", 0, 18_000),
    ...[0, 1, 2].map((n) => video(`b${n}`, "broll", 18_000 + n * 4000, 4000, n * 5000 + 300)),
  ]);
  put(doc, "music", [
    { type: "audio", id: "m", assetId: "song", startMs: 0, durationMs: 30_000, inMs: 0 },
  ]);
  return {
    doc,
    files: new Map(Object.entries({ talk, broll, song })),
    transcripts: new Map([["talk", words]]),
  };
}

export function put(doc: ProjectDoc, role: Track["role"], clips: Array<Partial<Clip> | object>) {
  const i = doc.tracks.findIndex((t) => t.role === role);
  doc.tracks[i] = Track.parse({ ...doc.tracks[i], clips });
}
