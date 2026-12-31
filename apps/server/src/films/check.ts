import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { isSourced, type ProjectDoc, projectDurationMs } from "@picassio/core";
import { soundRuns } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { fetchFiles } from "../media/export.ts";
import { mixSound, type SourceFile } from "../media/mix.ts";
import type { Size } from "../media/picture.ts";
import { renderParts } from "../media/render-pool.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { type Fault, framesIn, heardFaults, pictureFaults, type Shot } from "./faults.ts";
import { MEASURE, type Recording, recordingIn } from "./sound.ts";

/** Watches and listens to a whole film as it lies on the timeline, and puts its shots on sheets. */

/** Pictures a second for empty and frozen parts, their longer side, and a quarter of a second. */
const SWEEP = { fps: 30, long: 128, back: 8 };
/** The sides of the pictures that the model sees. */
const LOOK_LONG = 480;
/** shortcut: only the first ten minutes are watched, check the rest in parts once films are longer. */
const MOST_MS = 10 * 60_000;
/** Of each shot, soon after it begins and when its deed is done. */
const PARTS = [0.3, 0.85];
/** With more shots than this, one picture of each has to do, so that all fit on one sheet. */
const [FEW_SHOTS, A_SHEET] = [9, 20];

export interface FilmOnTimeline {
  doc: ProjectDoc;
  ownerId: string;
  projectId: string;
  shots: Shot[];
}
interface Context {
  services: Services;
  files: Record<string, SourceFile>;
  work: string;
  signal: AbortSignal;
}

export interface Watched {
  /** What only pictures and listening tell. The rest follows from the timeline and `recordings`. */
  faults: Fault[];
  sheets: { data: Buffer; pictures: string[] }[];
  /** How each file sounds, whatever the timeline does with it. */
  recordings: Map<string, Recording>;
}

export async function watchFilm(
  services: Services,
  { doc, ownerId, projectId, shots }: FilmOnTimeline,
  signal: AbortSignal,
): Promise<Watched> {
  const work = await newWork(services, "check", { ownerId, projectId });
  try {
    const files = await fetchFiles(services, doc, ownerId, work, signal, true);
    const context: Context = { services, files, work, signal };
    const [frames, sheets, heard, recordings] = await Promise.all([
      sweep(context, doc),
      sheetsOf(context, doc, shots),
      wordsHeard(context, doc, shots),
      recordingsOf(context, doc),
    ]);
    const faults = [
      ...pictureFaults(frames, SWEEP.fps, SWEEP.back, shots),
      ...(heard ? heardFaults(shots, heard) : []),
    ];
    return { faults, sheets, recordings };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function sizeOf({ canvas }: ProjectDoc, long: number): Size {
  const scale = Math.min(1, long / Math.max(canvas.width, canvas.height));
  const even = (side: number) => Math.max(2, 2 * Math.round((side * scale) / 2));
  return { width: even(canvas.width), height: even(canvas.height) };
}
const programsOf = ({ config: { FFMPEG_PATH, FFPROBE_PATH } }: Services) => ({
  FFMPEG_PATH,
  FFPROBE_PATH,
});

/** The whole film in small gray pictures, without captions, which move over a frozen picture too. */
async function sweep({ services, files, work, signal }: Context, doc: ProjectDoc) {
  const { fps, long, back } = SWEEP;
  const size = sizeOf(doc, long);
  const count = Math.floor((Math.min(MOST_MS, projectDurationMs(doc)) * fps) / 1000);
  const half = Math.ceil(count / 2);
  const parts = [
    { from: 0, to: half, path: join(work, "sweep-0.gray") },
    { from: half, to: count, path: join(work, "sweep-1.gray") },
  ].filter(({ from, to }) => to > from);
  const bare = {
    ...doc,
    tracks: doc.tracks.map((t) => (t.role === "captions" ? { ...t, clips: [] } : t)),
  };
  const encoder = ["-vf", "format=gray", "-f", "rawvideo"];
  await renderParts(
    { programs: programsOf(services), doc: bare, files, size, fps, encoder },
    parts,
    {
      ...{ signal, threads: 2, onFrames: () => {} },
    },
  );
  const pixels = await Promise.all(parts.map(({ path }) => readFile(path)));
  return framesIn(Buffer.concat(pixels), size.width * size.height, back);
}

/** Pictures of each shot with its captions, numbered, in the order of the film. */
async function sheetsOf(
  { services, files, work, signal }: Context,
  doc: ProjectDoc,
  shots: Shot[],
) {
  const { fps } = doc.canvas;
  const size = sizeOf(doc, LOOK_LONG);
  const moments = shots.flatMap(({ id, startMs, endMs }) =>
    (shots.length > FEW_SHOTS ? [0.6] : PARTS).map((part) => ({
      id,
      from: Math.floor(((startMs + (endMs - startMs) * part) * fps) / 1000),
    })),
  );
  // How it opens and how it ends decide the most.
  moments.unshift({ id: shots[0]!.id, from: 0 });
  const last = shots.at(-1)!;
  moments.push({ id: last.id, from: Math.ceil((last.endMs * fps) / 1000) - 2 });
  const parts = moments.map(({ from }, i) => ({
    from,
    to: from + 1,
    path: join(work, `look-${i}.png`),
  }));
  await renderParts({ programs: programsOf(services), doc, files, size, fps, encoder: [] }, parts, {
    ...{ signal, threads: 1, onFrames: () => {} },
  });
  registerFonts();
  const columns = size.height > size.width ? 6 : 4;
  const sheets = [];
  for (let first = 0; first < moments.length; first += A_SHEET) {
    const some = moments.slice(first, first + A_SHEET);
    const [w, h] = [size.width + 6, size.height + 6];
    const canvas = createCanvas(
      Math.min(columns, some.length) * w,
      Math.ceil(some.length / columns) * h,
    );
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const i of some.keys()) {
      const [x, y] = [(i % columns) * w, Math.floor(i / columns) * h];
      ctx.drawImage(await loadImage(await readFile(parts[first + i]!.path)), x, y);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x, y, 36, 26);
      ctx.fillStyle = "#000";
      ctx.font = '20px "Inter"';
      ctx.fillText(String(first + i + 1), x + 6, y + 20);
    }
    const pictures = some.map(({ id }, i) => `${first + i + 1} ${id}`);
    sheets.push({ data: await canvas.encode("jpeg", 85), pictures });
  }
  return sheets;
}

/** Which words a model hears in the voices. Without that model, the rest of the check is still worth having. */
async function wordsHeard(
  { services, files, work, signal }: Context,
  doc: ProjectDoc,
  shots: Shot[],
) {
  const { ffmpeg, speech, log } = services;
  const isVoice = new Set(shots.flatMap(({ made }) => made.voice ?? []));
  if (!isVoice.size || !speech.local) return undefined;
  const alone = {
    ...doc,
    tracks: doc.tracks.map((track) => ({
      ...track,
      clips: track.clips.filter((clip) => isSourced(clip) && isVoice.has(clip.assetId)),
    })),
  };
  const path = join(work, "voices.wav");
  const durationMs = Math.min(MOST_MS, projectDurationMs(doc));
  try {
    await mixSound(ffmpeg, alone, files, { startMs: 0, durationMs, to: path, signal });
    return (await speech.hearHere(path, signal)).words;
  } catch (err) {
    signal.throwIfAborted();
    log.warn({ err }, "the voices of a film could not be listened to");
    return undefined;
  }
}

/** Measures each file that is heard, once. */
async function recordingsOf({ services, files, signal }: Context, doc: ProjectDoc) {
  const heard = new Set(soundRuns(doc).map(({ clips }) => clips[0]!.assetId));
  const measured = [...heard].map(async (id) => {
    const { path, info } = files[id]!;
    if (!info.audio) return [];
    const { stdout, log } = await services.ffmpeg.run(
      // shortcut: hears the first ten minutes of a file, seek to the clip once films use longer ones.
      ["-t", String(MOST_MS / 1000), "-i", path, "-map", `0:${info.audio.index}`].concat(
        ...[["-af", MEASURE, "-f", "null", "-"]],
      ),
      { signal },
    );
    return [[id, recordingIn(stdout.toString(), log)] as const];
  });
  return new Map((await Promise.all(measured)).flat());
}
