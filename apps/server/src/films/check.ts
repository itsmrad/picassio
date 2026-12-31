import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  type Clip,
  isSourced,
  type ProjectDoc,
  projectDurationMs,
  type SpokenWord,
} from "@picassio/core";
import { registerFonts } from "@picassio/render/node";
import { fetchFiles } from "../media/export.ts";
import { mixSound, type SourceFile } from "../media/mix.ts";
import type { Size } from "../media/picture.ts";
import { renderParts } from "../media/render-pool.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import {
  captionFaults,
  endFaults,
  type Fault,
  framesIn,
  heardFaults,
  loudIn,
  pictureFaults,
  type Shot,
  soundFaults,
  voiceFaults,
} from "./faults.ts";

/** Watches and listens to a whole film as it lies on the timeline, and puts its shots on sheets. */

/** Pictures a second for empty and frozen parts, their longer side, and a quarter of a second. */
const SWEEP = { fps: 30, long: 128, back: 8 };
/** The sides of the pictures that the model sees. */
const LOOK_LONG = 480;
const SOUND_RATE = 12_000;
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
  words: SpokenWord[];
}
interface Context {
  services: Services;
  files: Record<string, SourceFile>;
  work: string;
  signal: AbortSignal;
}

export async function watchFilm(
  services: Services,
  { doc, ownerId, projectId, shots, words }: FilmOnTimeline,
  signal: AbortSignal,
): Promise<{ faults: Fault[]; sheets: { data: Buffer; pictures: string[] }[] }> {
  const work = await newWork(services, "check", { ownerId, projectId });
  try {
    const files = await fetchFiles(services, doc, ownerId, work, signal, true);
    const context: Context = { services, files, work, signal };
    const [frames, sheets, sound] = await Promise.all([
      sweep(context, doc),
      sheetsOf(context, doc, shots),
      listen(context, doc, shots),
    ]);
    const faults = [
      ...pictureFaults(frames, SWEEP.fps, SWEEP.back, shots),
      ...endFaults(doc, words),
      ...voiceFaults(doc, shots),
      ...captionFaults(doc, shots, words),
      ...soundFaults(sound, shots),
      ...(sound.heard ? heardFaults(shots, sound.heard) : []),
    ];
    return { faults, sheets };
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

/** How loud the voices are, and all else, and which words a model hears in the voices. */
async function listen({ services, files, work, signal }: Context, doc: ProjectDoc, shots: Shot[]) {
  const { ffmpeg, speech, log } = services;
  const durationMs = Math.min(MOST_MS, projectDurationMs(doc));
  const isVoice = new Set(shots.flatMap(({ made }) => made.voice ?? []));
  const partOf = async (name: string, wanted: (clip: Clip) => boolean) => {
    const ids = new Set(
      doc.tracks.flatMap((t) =>
        t.clips.flatMap((c) => (isSourced(c) && wanted(c) ? [c.assetId] : [])),
      ),
    );
    // Clips stay where they are, because music goes down under them. Only their sound is left out.
    const some = Object.fromEntries(
      Object.entries(files).map(([id, file]) => [
        id,
        ids.has(id) ? file : { ...file, info: { ...file.info, audio: null } },
      ]),
    );
    const path = join(work, `${name}.wav`);
    await mixSound(ffmpeg, doc, some, { startMs: 0, durationMs, to: path, signal });
    const plain = ["-ac", "1", "-ar", String(SOUND_RATE), "-f", "s16le", "pipe:1"];
    const { stdout } = await ffmpeg.run(["-i", path, ...plain], { signal });
    return { path, loud: loudIn(stdout, SOUND_RATE) };
  };
  const [voice, rest] = await Promise.all([
    partOf("voice", (clip) => isSourced(clip) && isVoice.has(clip.assetId)),
    partOf("rest", (clip) => isSourced(clip) && !isVoice.has(clip.assetId)),
  ]);
  // Without the model that listens, the rest of the check is still worth having.
  const heard =
    isVoice.size && speech.local
      ? await speech.hearHere(voice.path, signal).catch((err) => {
          signal.throwIfAborted();
          log.warn({ err }, "the voices of a film could not be listened to");
          return undefined;
        })
      : undefined;
  return { voice: voice.loud, rest: rest.loud, heard: heard?.words };
}
