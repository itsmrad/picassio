import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Asset } from "../assets/service.ts";
import { AppError } from "../errors.ts";
import type { JobContext } from "../jobs/queue.ts";
import { type Ffmpeg, seconds, TO_JPEG } from "../media/ffmpeg.ts";
import type { Services } from "../services.ts";
import { startOnce } from "../smart/start.ts";
import { newWork } from "../work.ts";
import { ANALYSER_VERSION, analyse } from "./analyse.ts";
import { describe, FIELD_KEYS, type Measures } from "./fields.ts";
import { grid, takeStills } from "./measure/stills.ts";

/** What can be known about a file without any AI service, so it is free. */
export const STUDY = "smart.study";

export interface Study {
  version: number;
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  shots: { startMs: number; endMs: number }[];
  /** What was measured, in words, such as "Cuts in the first 3 seconds: 4". */
  facts: string[];
  notes: string[];
}

/** What is less sure than this is left out. */
const SURE = 0.4;
const rounded = (_: string, value: unknown) =>
  typeof value === "number" ? Math.round(value * 100) / 100 : value;

const factsOf = (measures: Measures) =>
  FIELD_KEYS.flatMap((key) => {
    const found = measures[key];
    if (!found || found.confidence < SURE) return [];
    const { value } = found;
    const text = typeof value === "string" ? value : JSON.stringify(value, rounded);
    return [`${describe(key).label}: ${text}`];
  });

export async function studyJob(
  services: Services,
  { job, signal, progress }: JobContext,
): Promise<Record<string, unknown>> {
  const asset = await services.assets.get(job.payload.assetId as string, job.ownerId);
  return withOriginal(services, asset, job, signal, async (path) => {
    const { ffmpeg } = services;
    const { shots, measures, ...found } = await analyse(path, { ffmpeg, signal, progress });
    const { durationMs, width, height, fps, notes } = found;
    const study: Study = {
      ...{ version: ANALYSER_VERSION, durationMs, width, height, fps, notes },
      shots: shots.map(({ startMs, endMs }) => ({ startMs, endMs })),
      facts: factsOf(measures),
    };
    return { ...study };
  });
}

/** Measures a video, or finds what was measured before. */
export async function startStudy(services: Services, ownerId: string, assetId: string) {
  const before = await services.jobs.ofAsset(ownerId, assetId, { type: STUDY });
  const known = before.find(
    (job) => job.status === "succeeded" && job.result?.version === ANALYSER_VERSION,
  );
  return known ?? startOnce(services, { type: STUDY, ownerId, payload: { assetId } });
}

export async function withOriginal<T>(
  services: Services,
  asset: Asset,
  place: { ownerId: string; projectId?: string | null },
  signal: AbortSignal | undefined,
  use: (path: string) => Promise<T>,
): Promise<T> {
  const { original } = asset.files;
  if (!original) throw new AppError(409, "not_ready", "This file is not ready yet.");
  const work = await newWork(services, "study", place);
  try {
    const path = join(work, "original");
    await services.storage.getFile(original, path, signal);
    return await use(path);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

interface Sheet {
  times: number[];
  jpeg: Buffer;
}

/** Pictures of a video at these moments, some on each sheet, left to right, then down. */
export function sheetsOf(
  services: Services,
  asset: Asset,
  { times, onEach, longest }: { times: number[]; onEach: number; longest: number },
  signal?: AbortSignal,
): Promise<Sheet[]> {
  const { ffmpeg } = services;
  return withOriginal(services, asset, asset, signal, async (path) => {
    const { video, durationMs } = await ffmpeg.probe(path, { signal });
    if (!video) throw new AppError(422, "not_a_video", "This file has no picture in it.");
    const stills = await takeStills(ffmpeg, path, { ...video, durationMs }, times, signal, longest);
    const sheets: Sheet[] = [];
    for (let from = 0; from < stills.length; from += onEach) {
      const some = stills.slice(from, from + onEach);
      sheets.push({ times: some.map((s) => s.atMs), jpeg: await grid(ffmpeg, some, signal) });
    }
    return sheets;
  });
}

/** A picture file, small enough for a model. */
export function pictureOf(services: Services, asset: Asset, longest: number, signal?: AbortSignal) {
  const size = `scale=${longest}:${longest}:force_original_aspect_ratio=decrease:force_divisible_by=2`;
  const jpeg = ["-frames:v", "1", "-vf", `${size},${TO_JPEG}`, "-c:v", "mjpeg", "-q:v", "4"];
  return withOriginal(services, asset, asset, signal, async (path) => {
    const args = ["-i", path, ...jpeg, "-f", "image2pipe", "pipe:1"];
    return (await services.ffmpeg.run(args, { signal })).stdout;
  });
}

/** One moment of a video as a picture file of its own, for example to start another clip from. */
export async function keepMoment(
  services: Services,
  asset: Asset,
  { atMs, projectId, ownerId }: { atMs: number; projectId: string; ownerId: string },
  signal?: AbortSignal,
): Promise<Asset> {
  const { assets, ffmpeg } = services;
  const name = `${asset.name}, at ${Math.round(atMs / 100) / 10} s`;
  return withOriginal(services, asset, asset, signal, async (path) => {
    const picture = await stillAt(ffmpeg, path, atMs, signal);
    const made = await assets.createIfItFits({
      ...{ ownerId, projectId, name, kind: "image", mime: "image/png", source: "edited" },
      ...{ status: "processing", sizeBytes: picture.length },
    });
    const place = assets.uploadPath(made.id);
    await mkdir(dirname(place), { recursive: true });
    await writeFile(place, picture);
    return assets.ingest(made, place);
  });
}

async function stillAt(ffmpeg: Ffmpeg, path: string, atMs: number, signal?: AbortSignal) {
  const png = ["-map", "0:V:0", "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "pipe:1"];
  const { stdout } = await ffmpeg.run(["-ss", seconds(atMs), "-i", path, ...png], { signal });
  if (stdout.length) return stdout;
  throw new AppError(422, "no_picture", "There is no picture at this moment of the clip.");
}
