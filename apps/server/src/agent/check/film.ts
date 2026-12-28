import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, type Image, loadImage } from "@napi-rs/canvas";
import {
  type Clip,
  isSourced,
  isTall,
  type ProjectDoc,
  projectDurationMs,
  SAFE,
  type SpokenWord,
  type Transcripts,
} from "@picassio/core";
import { isOpaque, readGraphic } from "@picassio/graphics";
import { type Ctx, clipBox, soundRuns } from "@picassio/render";
import { registerFonts } from "@picassio/render/node";
import { fetchFiles } from "../../media/export.ts";
import { mixSound, type SourceFile } from "../../media/mix.ts";
import type { Size } from "../../media/picture.ts";
import { renderParts } from "../../media/render-pool.ts";
import type { Services } from "../../services.ts";
import type { Box, Picture } from "../../smart/detect.ts";
import { newWork } from "../../work.ts";
import { sec } from "../time.ts";
import { movementFaults, type Speaking, stillFaults, voiceFaults } from "./alive.ts";
import {
  brokenOff,
  endFaults,
  type Fault,
  framesIn,
  loudIn,
  type Named,
  outside,
  pictureFaults,
  STEP_MS,
  saidAt,
  shownClips,
  soundFaults,
  textFaults,
  voiceRanges,
  wordsCutInHalf,
} from "./faults.ts";
import { isOver, type Moment, momentsOf } from "./moments.ts";
import { openingFaults } from "./opening.ts";
import { isOnlyWords, unknownFigures, wordsFaults, wordsOn } from "./pictures.ts";

/** Looks at and listens to a whole film as it lies on the timeline, before anybody calls it ready. */

export interface Film {
  doc: ProjectDoc;
  ownerId: string;
  projectId: string;
  transcripts: Transcripts;
  words: SpokenWord[];
  named: Named;
  /** Everything that may be stated as a fact. Undefined when nobody knows what the user gave. */
  known: string | undefined;
  /** The user wants it to open on words alone. */
  opensAsAsked: boolean;
  /** What a made voice says. */
  voice: { text: string; atMs: number }[];
  speaking: Speaking;
}
export interface Seen extends Moment {
  /** What is said there. Empty when nobody speaks. */
  said: string;
  /** What stands on the picture, besides captions. */
  written: string;
  /** Nothing but words is there. */
  onlyWords: boolean;
  /** The same for the same picture. */
  hash: string;
  picture: Image;
}
export interface Checked {
  faults: Fault[];
  seen: Seen[];
}

/** Pictures a second for black and frozen parts, and the longer side of those pictures. */
const SWEEP = { fps: 4, long: 128 };
/** The longer side of the pictures that the assistant sees. Text that is readable here is readable on a phone. */
const LOOK_LONG = 568;
const SOUND_RATE = 12_000;
/** shortcut: only the first ten minutes are drawn and heard, check the rest in parts once films are longer. */
const MOST_MS = 10 * 60_000;

export async function checkFilm(
  services: Services,
  film: Film,
  signal: AbortSignal,
): Promise<Checked> {
  const { doc, ownerId, projectId, words, transcripts, named, known, voice } = film;
  const { speaking, opensAsAsked } = film;
  const moments = momentsOf(doc);
  const work = await newWork(services, "check", { ownerId, projectId });
  try {
    const files = await fetchFiles(services, doc, ownerId, work, signal, true);
    const context: Context = { services, files, work, signal };
    const [frames, looks, loud] = await Promise.all([
      sweep(context, withoutText(doc, false)),
      lookAt(context, film, moments),
      listen(context, doc),
    ]);
    const faults = [
      ...pictureFaults(frames, SWEEP.fps, words),
      ...movementFaults(frames, SWEEP.fps, doc),
      ...soundFaults(loud, voiceRanges(doc, words)),
      ...brokenOff(doc, transcripts, loud.rest, named),
      ...wordsCutInHalf(doc, transcripts, named),
      ...textFaults(doc, named),
      ...looks.faults,
      ...endFaults(doc, words),
      ...(opensAsAsked ? [] : openingFaults(doc)),
      ...wordsFaults(doc),
      ...voiceFaults(doc, speaking),
      ...stillFaults(doc, speaking.own),
      ...(known === undefined ? [] : unknownFigures(doc, voice, known, named)),
    ];
    return { seen: looks.seen, faults: faults.sort((a, b) => a.atMs - b.atMs) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

interface Context {
  services: Services;
  files: Record<string, SourceFile>;
  work: string;
  signal: AbortSignal;
}

/** Text that lies over a picture. A graphic with a ground of its own is a picture itself. */
function isText(clip: Clip) {
  if (clip.type === "caption" || clip.type === "text") return true;
  const spec = clip.type === "graphic" && readGraphic(clip.graphic);
  return !!spec && !isOpaque(spec);
}

/** Without captions, and without the other texts too if `all`. */
const withoutText = (doc: ProjectDoc, all: boolean): ProjectDoc => ({
  ...doc,
  tracks: doc.tracks.map((track) => ({
    ...track,
    clips: track.clips.filter((c) => c.type !== "caption" && !(all && isText(c))),
  })),
});

function sizeOf({ canvas }: ProjectDoc, long: number): Size {
  const scale = Math.min(1, long / Math.max(canvas.width, canvas.height));
  const even = (side: number) => Math.max(2, 2 * Math.round((side * scale) / 2));
  return { width: even(canvas.width), height: even(canvas.height) };
}

/** The whole film in small gray pictures. */
async function sweep({ services, files, work, signal }: Context, doc: ProjectDoc) {
  const { FFMPEG_PATH, FFPROBE_PATH } = services.config;
  const size = sizeOf(doc, SWEEP.long);
  const count = Math.ceil((Math.min(MOST_MS, projectDurationMs(doc)) * SWEEP.fps) / 1000);
  if (!count) return [];
  const half = Math.ceil(count / 2);
  const parts = [
    { from: 0, to: half, path: join(work, "sweep-0.gray") },
    { from: half, to: count, path: join(work, "sweep-1.gray") },
  ].filter(({ from, to }) => to > from);
  const programs = { FFMPEG_PATH, FFPROBE_PATH };
  const encoder = ["-vf", "format=gray", "-f", "rawvideo"];
  await renderParts({ ...{ programs, doc, files, size }, fps: SWEEP.fps, encoder }, parts, {
    signal,
    threads: 2,
    onFrames: () => {},
  });
  const pixels = await Promise.all(parts.map(({ path }) => readFile(path)));
  return framesIn(Buffer.concat(pixels), size.width * size.height);
}

/** The moments as pictures, with what is wrong with the text on them. */
async function lookAt(context: Context, film: Film, moments: Moment[]) {
  const { doc, words, named } = film;
  const { services, signal } = context;
  const pictures = await draw(context, doc, moments, "full");
  const clipsAt = moments.map(({ atMs }) =>
    doc.tracks.flatMap((t) =>
      t.hidden ? [] : t.clips.filter((c) => isOver(c, atMs) && isText(c)),
    ),
  );
  const faults: Fault[] = [];
  registerFonts();
  const ctx = createCanvas(1, 1).getContext("2d") as unknown as Ctx;
  const told = new Set<string>();
  const tell = (key: string, fault: Fault | undefined) => {
    if (fault && !told.has(key)) faults.push(fault);
    if (fault) told.add(key);
  };
  const keyOf = (clip: Clip) => (clip.type === "caption" ? "captions" : clip.id);
  const boxesAt = moments.map(({ atMs }, i) =>
    clipsAt[i]!.flatMap((clip) => {
      const box = clip.type !== "graphic" && clipBox(ctx, doc, clip, atMs);
      return box ? [{ clip, box }] : [];
    }),
  );
  for (const boxes of boxesAt)
    for (const { clip, box } of boxes) tell(`out ${keyOf(clip)}`, outside(doc, clip, box, named));

  // Only where there is text can it cover somebody.
  const covered = moments.flatMap((moment, i) => (clipsAt[i]!.length ? [{ ...moment, i }] : []));
  if (covered.length) {
    const bare = await draw(context, withoutText(doc, true), covered, "bare");
    const pixels = bare.map(pixelsOf);
    // Without the file that finds faces, the rest of the check is still worth having.
    const faces = await services.smartThread.run("facesIn", pixels, signal).catch((err) => {
      signal.throwIfAborted();
      services.log.warn({ err }, "faces could not be looked for");
      return pixels.map(() => []);
    });
    const allFaces = faces.flat().filter(isLarge);
    covered.forEach(({ i, atMs }, n) => {
      const full = pixelsOf(pictures[i]!);
      for (const face of faces[n]!.filter(isLarge)) {
        if (changedIn(face, full, pixels[n]!) < MOST_COVERED) continue;
        const on = [...clipsAt[i]!].sort(
          (a, b) => Number(b.type === "caption") - Number(a.type === "caption"),
        );
        // Of several texts, the one whose box meets the face.
        const clip =
          boxesAt[i]!.find(({ box }) => meets(face, box, doc.canvas))?.clip ??
          on.find((c) => c.type === "graphic") ??
          on[0]!;
        tell(`face ${keyOf(clip)}`, coversFace(clip, atMs, freeHeight(doc, allFaces), named));
      }
    });
  }
  const seen = moments.map((moment, i): Seen => {
    const picture = pictures[i]!;
    const hash = createHash("sha256").update(pixelsOf(picture).data).digest("hex");
    const there = shownClips(doc).filter((clip) => isOver(clip, moment.atMs));
    const written = there.map(wordsOn).filter(Boolean).join(" / ");
    const onlyWords = isOnlyWords(doc, moment.atMs);
    return { ...moment, picture, hash, written, onlyWords, said: saidAt(words, moment.atMs) };
  });
  return { seen, faults };
}

async function draw(
  { services, files, work, signal }: Context,
  doc: ProjectDoc,
  moments: Moment[],
  name: string,
): Promise<Image[]> {
  const { FFMPEG_PATH, FFPROBE_PATH } = services.config;
  const { fps } = doc.canvas;
  const parts = moments.map(({ atMs }, i) => {
    const from = Math.floor(((atMs + 0.6) * fps) / 1000);
    return { from, to: from + 1, path: join(work, `${name}-${i}.png`) };
  });
  await renderParts(
    {
      ...{ programs: { FFMPEG_PATH, FFPROBE_PATH }, doc, files, fps },
      ...{ size: sizeOf(doc, LOOK_LONG), encoder: [] },
    },
    parts,
    { signal, threads: 1, onFrames: () => {} },
  );
  return Promise.all(parts.map(async ({ path }) => loadImage(await readFile(path))));
}

function pixelsOf(image: Image): Picture {
  const { width, height } = image;
  const ctx = createCanvas(width, height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) data.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
  return { data, width, height };
}

/** Faces in the background are too small for anybody to miss. */
const isLarge = ({ h }: Box) => h > 0.07;
/** Part of a face that text may touch, such as a chin. */
const MOST_COVERED = 0.12;
const OTHER = 30;

/** How much of a face looks different once the text is there. */
export function changedIn({ x, y, w, h }: Box, a: Picture, b: Picture): number {
  const { width, height } = a;
  const [left, right] = [x - w / 2, x + w / 2].map((v) =>
    Math.min(width, Math.max(0, Math.round(v * width))),
  );
  const [top, bottom] = [y - h / 2, y + h / 2].map((v) =>
    Math.min(height, Math.max(0, Math.round(v * height))),
  );
  let [changed, all] = [0, 0];
  for (let row = top!; row < bottom!; row++)
    for (let column = left!; column < right!; column++) {
      const at = (row * width + column) * 3;
      all++;
      if ([0, 1, 2].some((c) => Math.abs(a.data[at + c]! - b.data[at + c]!) > OTHER)) changed++;
    }
  return all ? changed / all : 0;
}

const meets = (
  face: Box,
  box: { x: number; y: number; width: number; height: number },
  canvas: Size,
) =>
  Math.abs(face.x * canvas.width - box.x) < (face.w * canvas.width + box.width) / 2 &&
  Math.abs(face.y * canvas.height - box.y) < (face.h * canvas.height + box.height) / 2;

/** Half of the height that two lines of text take, with some air. */
const LINES = 0.07;
/** The best height for text that no large face reaches in any of the pictures. */
export function freeHeight(doc: ProjectDoc, faces: Box[]): number | undefined {
  const heights = isTall(doc.canvas)
    ? [SAFE.bottom - 0.05, 0.55, 0.68, 0.72, SAFE.top + 0.05]
    : [0.85, 0.9, 0.12, 0.7];
  return heights.find((at) => faces.every(({ y, h }) => Math.abs(y - at) > h / 2 + LINES));
}

function coversFace(clip: Clip, atMs: number, free: number | undefined, named: Named): Fault {
  const [what, tool] =
    clip.type === "caption"
      ? ["The captions cover", 'captions with action "style" and']
      : [`${named(clip)} covers`, `change_clips ${named(clip)} with`];
  const place = `${clip.type === "caption" ? "height" : "y"} ${free}`;
  const fix =
    clip.type === "graphic"
      ? `Choose another variant for ${named(clip)}, or show it while no face is there.`
      : free === undefined
        ? "Faces fill the picture there: make the text smaller, or show it at another moment."
        : `${tool} ${place}.`;
  return { atMs, what: `${what} a face at ${sec(atMs)}s.`, fix, isSure: true };
}

/** How loud the music is, and everything else, all along the film. */
async function listen({ services, files, work, signal }: Context, doc: ProjectDoc) {
  const { ffmpeg } = services;
  const durationMs = Math.min(MOST_MS, projectDurationMs(doc));
  const isMusic = (clip: Clip) =>
    doc.tracks.some((t) => t.role === "music" && t.clips.includes(clip));
  const heard = soundRuns(doc).flatMap(({ clips }) => clips);
  const loudOf = async (name: string, wanted: Clip[]) => {
    const ids = new Set(wanted.flatMap((c) => (isSourced(c) ? [c.assetId] : [])));
    if (!ids.size || !durationMs) return [];
    // Clips stay where they are, because music goes down under them. Only their sound is left out.
    const some = Object.fromEntries(
      Object.entries(files).map(([id, file]) => [
        id,
        ids.has(id) ? file : { ...file, info: { ...file.info, audio: null } },
      ]),
    );
    const to = join(work, `${name}.wav`);
    await mixSound(ffmpeg, doc, some, { startMs: 0, durationMs, to, signal });
    const plain = ["-ac", "1", "-ar", String(SOUND_RATE), "-f", "s16le", "pipe:1"];
    return loudIn((await ffmpeg.run(["-i", to, ...plain], { signal })).stdout, SOUND_RATE);
  };
  const [music, rest] = await Promise.all([
    loudOf("music", heard.filter(isMusic)),
    loudOf(
      "rest",
      heard.filter((c) => !isMusic(c)),
    ),
  ]);
  const silence = Array.from(
    { length: Math.max(music.length, rest.length) || Math.floor(durationMs / STEP_MS) },
    () => -120,
  );
  return { music: music.length ? music : silence, rest: rest.length ? rest : silence };
}

/** Pictures on one sheet, numbered from `first`. One large picture costs less than many small ones. */
export async function sheetOf(seen: Seen[], first: number): Promise<Buffer> {
  const { width, height } = seen[0]!.picture;
  const columns = Math.min(seen.length, width > height * 1.3 ? 3 : 4);
  const rows = Math.ceil(seen.length / columns);
  const GAP = 6;
  const canvas = createCanvas(columns * (width + GAP) - GAP, rows * (height + GAP) - GAP);
  const ctx = canvas.getContext("2d");
  registerFonts();
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, { picture }] of seen.entries()) {
    const [x, y] = [(i % columns) * (width + GAP), Math.floor(i / columns) * (height + GAP)];
    ctx.drawImage(picture, x, y);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, 34, 24);
    ctx.fillStyle = "#000000";
    ctx.font = '18px "Inter"';
    ctx.fillText(String(first + i), x + 6, y + 18);
  }
  return canvas.encode("jpeg", 82);
}
/** So that small text stays readable, no more than this on one sheet. */
export const A_SHEET = 8;
