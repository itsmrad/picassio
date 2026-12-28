import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import {
  type Clip,
  clipEnd,
  isSourced,
  newId,
  type ProjectDoc,
  projectDurationMs,
} from "@picassio/core";
import { imagesIn, readGraphic } from "@picassio/graphics";
import { withCover } from "@picassio/render";
import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { type Db, lockOwner, type Tx } from "../db/client.ts";
import { assets as assetTable, jobs as jobTable } from "../db/schema.ts";
import { AppError, inQuotes, PlainError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { sceneOf } from "../scenes/film.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import {
  type ExportPlan,
  ExportSettings,
  expectedBytes,
  FORMATS,
  pictureEncoder,
  planExport,
  soundEncoder,
} from "./export-settings.ts";
import { FfmpegError, type Loudness, TO_JPEG } from "./ffmpeg.ts";
import { type Chip, chipEncoder, isWorthChip } from "./hardware.ts";
import { finishSound, hasSound, mixSound, type SourceFile } from "./mix.ts";
import { normalise, shrink } from "./picture.ts";
import { mostThreads, NoMemory, renderParts, threadsWhenFree } from "./render-pool.ts";
import type { Part } from "./render-worker.ts";

const HOUR = 3600_000;
/** Whole seconds, so that a part's length is exact at every frame rate. */
const PART_SECONDS = 20;
const THUMB_SIZE = 480;

interface ExportPayload {
  settings: ExportSettings;
  revision: number;
  /** Storage key of the project as it was when the export was asked for. */
  snapshot: string;
  /** About how large the file gets. */
  bytes: number;
  /** The answer in the chat that asked for it. */
  runId?: string;
}

/** Queues an export of the project as it is now. Later edits do not change it. */
export async function requestExport(
  services: Services,
  input: { projectId: string; ownerId: string; settings: ExportSettings; runId?: string },
) {
  const { projects, jobs, storage, config, assets, database } = services;
  const { projectId, ownerId, settings, runId } = input;
  const project = await projects.get(projectId, ownerId);
  const { format, cover, startMs } = settings;
  const plan = planExport(project.doc, settings);
  const doc =
    format === "png" && cover !== undefined ? withCover(project.doc, cover, startMs) : project.doc;
  if (FORMATS[format].kind === "audio" && !hasSound(doc)) {
    throw new AppError(422, "no_sound", "This project has no sound. Export it as a video instead.");
  }
  for (const asset of await sources(services, partOf(doc, plan), ownerId)) {
    if (!sceneOf(asset)?.draft) continue;
    const text = `${inQuotes(asset.name)} is still being filmed in full size. Export it when that is done.`;
    throw new AppError(409, "not_ready", text);
  }
  const bytes = expectedBytes(plan, settings);
  const checkRoom = async (tx: Db | Tx) =>
    assets.checkRoom(ownerId, bytes + (await unfinishedBytes(tx, ownerId)), tx);
  // Refused before the project is saved, when that is clear already.
  await checkRoom(database.db);

  const snapshot = `exports/${newId("tsk")}.json`;
  const folder = join(config.DATA_DIR, "work");
  // Kept until a job names the saved project, so that `forgetUnasked` can find it after a crash.
  const file = join(folder, snapshot.replace("/", "-"));
  await mkdir(folder, { recursive: true });
  const payload: ExportPayload = { settings, revision: project.revision, snapshot, bytes, runId };
  let job: Job;
  try {
    await writeFile(file, JSON.stringify(doc));
    await storage.putFile(snapshot, file, "application/json");
    job = await database.db.transaction(async (tx) => {
      // Again, because several asked for at once must not all see the same free room.
      await lockOwner(tx, ownerId);
      await checkRoom(tx);
      return jobs.enqueue({ type: "export", ownerId, projectId, payload: { ...payload } }, tx);
    });
  } catch (error) {
    await storage.remove([snapshot]);
    await rm(file, { force: true });
    throw error;
  }
  await rm(file, { force: true });
  return job;
}

/** The room that this person's other exports will take once they are done. */
async function unfinishedBytes(db: Db | Tx, ownerId: string): Promise<number> {
  const [row] = await db
    .select({ bytes: sql<number>`coalesce(sum((${jobTable.payload}->>'bytes')::float8), 0)` })
    .from(jobTable)
    .where(
      and(
        eq(jobTable.ownerId, ownerId),
        eq(jobTable.type, "export"),
        inArray(jobTable.status, ["queued", "running"]),
      ),
    );
  return row!.bytes;
}

/** Clips this close may still be needed, because one fades into the other. */
const NEAR_MS = 5000;
const isNear = (clip: Clip, fromMs: number, toMs: number) =>
  clip.startMs < toMs + NEAR_MS && clipEnd(clip) > fromMs - NEAR_MS;

/** The project with only the clips that an export of these frames may need, to find their files. */
function partOf(doc: ProjectDoc, { fps, from, to }: ExportPlan): ProjectDoc {
  const near = (clip: Clip) => isNear(clip, (from * 1000) / fps, (to * 1000) / fps);
  return { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.filter(near) })) };
}

/** The files a project plays. Fails when one of them cannot be used. */
async function sources({ assets }: Services, doc: ProjectDoc, ownerId: string): Promise<Asset[]> {
  const used = new Set<string>();
  for (const track of doc.tracks) {
    if (track.muted && (track.hidden || track.kind === "audio")) continue;
    for (const clip of track.clips) {
      if (isSourced(clip) || clip.type === "image") used.add(clip.assetId);
      const graphic = clip.type === "graphic" && readGraphic(clip.graphic);
      // The renderer draws a graphic without an image that is gone.
      if (graphic) for (const id of imagesIn(graphic)) if (doc.assets[id]) used.add(id);
    }
  }
  const found = await assets.getMany([...used], ownerId);
  for (const id of used) {
    const asset = found.find((a) => a.id === id);
    const name = inQuotes(asset?.name ?? doc.assets[id]?.name ?? "A file");
    if (!asset || asset.status === "failed") {
      throw new AppError(422, "missing_file", `${name} cannot be used. Remove or replace it.`);
    }
    if (!asset.files.original) {
      throw new AppError(409, "not_ready", `${name} is still being imported. Try again soon.`);
    }
  }
  return found;
}

/** Where an export stores what it made. */
const madeBy = (job: Pick<Job, "id">) => ({
  original: `exports/${job.id}/original`,
  thumb: `exports/${job.id}/thumb`,
});

/** The asset of what an export made, once there is one. It may belong to somebody else by now. */
async function resultOf(db: Db | Tx, job: Job): Promise<Asset | undefined> {
  const [asset] = await db
    .select()
    .from(assetTable)
    .where(sql`${assetTable.files}->>'original' = ${madeBy(job).original}`);
  return asset;
}

/** Renders a project into one file. Finished parts stay on disk, so a second try goes on from there. */
export async function runExport(
  services: Services,
  context: JobContext,
  chip: Promise<Chip | null>,
) {
  const { jobs, database } = services;
  const { job, signal } = context;
  const { revision } = job.payload as unknown as ExportPayload;
  const work = workFolder(services, job);
  try {
    // There already when the server stopped just before the job was done. Its file has to stay as it is.
    const asset =
      (await resultOf(database.db, job)) ?? (await makeAsset(services, context, chip, work));
    // Previews for editing with the result. Nobody waits for these.
    await jobs.enqueue({
      type: "asset.ingest",
      ownerId: job.ownerId,
      projectId: job.projectId,
      payload: { assetId: asset.id, path: join(work, "none") },
      priority: -10,
      idempotencyKey: `previews ${asset.id}`,
    });
    await rm(work, { recursive: true, force: true });
    return { assetId: asset.id, revision };
  } catch (error) {
    if (signal.aborted || error instanceof PermanentError) throw error;
    // It has waited long enough.
    if (error instanceof NoMemory) throw new PermanentError(error.message);
    // The project changed state, not the machine: trying again cannot help.
    if (error instanceof AppError) throw new PermanentError(error.message);
    if (/No space left/i.test(String(error))) {
      // Its finished parts would leave no room for anyone, not even for the next try.
      await rm(work, { recursive: true, force: true });
      throw new PlainError("The server has run out of disk space. Try again later.");
    }
    if (error instanceof FfmpegError) {
      services.log.warn({ err: error, job: job.id }, "export failed in FFmpeg");
      throw new PlainError("The video could not be made. Try again, or export a shorter part.");
    }
    // The message is shown to people, and this one may hold a path or a storage key.
    services.log.error({ err: error, job: job.id }, "export failed");
    throw new PlainError("Something went wrong on our side. Please try again.");
  }
}

async function makeAsset(
  services: Services,
  context: JobContext,
  chip: Promise<Chip | null>,
  work: string,
): Promise<Asset> {
  const { storage, ffmpeg, projects, assets, database } = services;
  const { job, signal, progress } = context;
  const { settings, revision, snapshot } = job.payload as unknown as ExportPayload;
  if (!snapshot) throw new PermanentError("This export is too old. Start a new one.");
  await mkdir(work, { recursive: true });
  const doc: ProjectDoc = JSON.parse(await text(storage.read(snapshot)));
  const plan = planExport(doc, settings);
  progress(0, "Getting files");
  const files = await fetchFiles(services, partOf(doc, plan), job.ownerId, work, signal);
  const output = join(work, `result.${settings.format}`);
  await renderFile(context, { doc, plan, settings, files, work, output, services, chip });

  progress(0.98, "Saving");
  const info = await ffmpeg.probe(output, { signal });
  const isVideo = info.kind === "video";
  const thumb = join(work, "thumb.jpg");
  if (info.video) {
    const size = shrink(info.video, { long: THUMB_SIZE });
    const at = isVideo ? String(Math.min(1, info.durationMs / 10_000)) : "0";
    const look = isVideo ? normalise(info.video, size) : `scale=${size.width}:${size.height}`;
    await ffmpeg.run(
      ["-ss", at, "-i", output, "-frames:v", "1", "-vf", `${look},${TO_JPEG}`].concat([
        "-c:v",
        "mjpeg",
        "-q:v",
        "4",
        "-f",
        "image2",
        "-update",
        "1",
        thumb,
      ]),
      { signal },
    );
  }
  const { original, thumb: thumbKey } = madeBy(job);
  const { mime, kind } = FORMATS[settings.format];
  await storage.putFile(original, output, mime);
  if (info.video) await storage.putFile(thumbKey, thumb, "image/jpeg");

  const project = await projects.get(job.projectId!, job.ownerId);
  // Another run of this job may have been faster, when this one lost its lease.
  const made = await resultOf(database.db, job);
  if (made) return made;
  return assets.create({
    ownerId: job.ownerId,
    projectId: job.projectId,
    kind,
    name: `${project.name}.${settings.format}`,
    status: "ready",
    source: "export",
    mime,
    sizeBytes: (await stat(output)).size,
    durationMs: kind === "image" ? null : info.durationMs,
    width: info.video?.width ?? null,
    height: info.video?.height ?? null,
    fps: isVideo ? info.video!.fps : null,
    hasAudio: info.audio !== null,
    files: { original, ...(info.video && { thumb: thumbKey }) },
    generation: { export: settings, revision },
  });
}

/** Shorter side of the pictures from `lookAt`. Enough to see faces and read titles. */
const LOOK_SIZE = 480;

/** Small JPEGs of the timeline at some moments, each drawn as an export would. */
export async function lookAt(
  services: Services,
  {
    doc,
    ownerId,
    projectId,
    times,
  }: {
    doc: ProjectDoc;
    ownerId: string;
    projectId?: string;
    times: number[];
  },
  signal: AbortSignal,
): Promise<Buffer[]> {
  const { config, ffmpeg } = services;
  const resolution = Math.min(LOOK_SIZE, doc.canvas.width, doc.canvas.height);
  const plans = times.map((startMs) => {
    // The very end shows the last frame, not what comes after it.
    const last = Math.max(0, projectDurationMs(doc) - 1000 / doc.canvas.fps);
    const settings = { format: "png", startMs: Math.round(Math.min(startMs, last)), resolution };
    return planExport(doc, ExportSettings.parse(settings));
  });
  const isSeen = (clip: Clip) => times.some((ms) => isNear(clip, ms, ms));
  const seen: ProjectDoc = {
    ...doc,
    tracks: doc.tracks
      .filter((t) => t.kind === "visual" && !t.hidden)
      .map((t) => ({ ...t, clips: t.clips.filter(isSeen) })),
  };
  const work = await newWork(services, "look", { ownerId, projectId });
  try {
    const files = await fetchFiles(services, seen, ownerId, work, signal, true);
    const parts = plans.map(({ from }, i) => ({
      from,
      to: from + 1,
      path: join(work, `${i}.png`),
    }));
    const { size, fps } = plans[0]!;
    const programs = { FFMPEG_PATH: config.FFMPEG_PATH, FFPROBE_PATH: config.FFPROBE_PATH };
    await renderParts({ programs, doc: seen, files, size, fps, encoder: [] }, parts, {
      ...{ signal, threads: 1, onFrames: () => {} },
    });
    return await Promise.all(
      parts.map(async ({ path }) => {
        const jpeg = ["-vf", TO_JPEG, "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"];
        return (await ffmpeg.run(["-i", path, ...jpeg], { signal })).stdout;
      }),
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const workFolder = ({ config }: Pick<Services, "config">, job: Job) =>
  join(config.DATA_DIR, "work", `export-${job.id}`);

/** A failed export keeps its finished parts for another try. A cancelled one starts from nothing. */
export async function exportStopped(services: Services, job: Job) {
  if (job.status !== "cancelled") return;
  await rm(workFolder(services, job), { recursive: true, force: true });
}

/**
 * Removes what exports that are done, or that ended before `since`, left in the storage: the saved
 * project, and a finished file that never became an asset.
 */
export async function forgetSnapshots({ database: { db }, storage }: Services, since: Date) {
  const over = and(
    eq(jobTable.type, "export"),
    sql`jsonb_exists(${jobTable.payload}, 'snapshot')`,
    or(
      eq(jobTable.status, "succeeded"),
      and(inArray(jobTable.status, ["failed", "cancelled"]), lt(jobTable.finishedAt, since)),
    ),
  );
  const problems: unknown[] = [];
  for (const { id, payload } of await db.select().from(jobTable).where(over)) {
    const forgotten = db.transaction(async (tx) => {
      // Checked again, because someone may have asked for another try just now.
      const [job] = await tx
        .update(jobTable)
        .set({ payload: sql`${jobTable.payload} - 'snapshot'` })
        .where(and(eq(jobTable.id, id), over))
        .returning();
      if (!job) return;
      const unused = (await resultOf(tx, job)) ? [] : Object.values(madeBy(job));
      // Before the row forgets the name, so that the next round goes on after a crash.
      await storage.remove([(payload as unknown as ExportPayload).snapshot, ...unused]);
    });
    await forgotten.catch((error) => problems.push(error));
  }
  if (problems.length) throw new AggregateError(problems, "Some old exports could not go yet.");
}

/**
 * Removes the saved project of an export that no job was made for, because the server stopped just
 * then. `name` is that of the local copy it left in the work folder.
 */
export async function forgetUnasked({ database: { db }, storage }: Services, name: string) {
  if (!/^exports-tsk_\w+\.json$/.test(name)) return;
  const snapshot = name.replace("-", "/");
  const [job] = await db
    .select({ id: jobTable.id })
    .from(jobTable)
    .where(and(eq(jobTable.type, "export"), sql`${jobTable.payload}->>'snapshot' = ${snapshot}`));
  if (!job) await storage.remove([snapshot]);
}

/** Deletes an export that is not running, with everything it stored, also one that stopped halfway. */
export async function eraseExport(
  services: Pick<Services, "config" | "database" | "storage">,
  job: Job,
) {
  const { database, storage } = services;
  const { snapshot } = job.payload as Partial<ExportPayload>;
  await rm(workFolder(services, job), { recursive: true, force: true });
  const made = (await resultOf(database.db, job)) ? [] : Object.values(madeBy(job));
  await storage.remove(snapshot ? [snapshot, ...made] : made);
  await database.db.delete(jobTable).where(eq(jobTable.id, job.id));
}

async function text(stream: AsyncIterable<Buffer>) {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

async function fetchFiles(
  services: Services,
  doc: ProjectDoc,
  ownerId: string,
  work: string,
  signal: AbortSignal,
  /** Takes the small copies of videos, where there are any. */
  small = false,
): Promise<Record<string, SourceFile>> {
  const files: Record<string, SourceFile> = {};
  for (const asset of await sources(services, doc, ownerId)) {
    const path = join(work, asset.id);
    const { original, proxy } = asset.files;
    const key = small && asset.kind === "video" && proxy ? proxy : original!;
    await services.storage.getFile(key, path, signal);
    const info = await services.ffmpeg.probe(path, { signal });
    // The import may have left out sound that cannot be used.
    if (!asset.hasAudio) info.audio = null;
    files[asset.id] = { path, info };
  }
  return files;
}

/**
 * What Instagram and YouTube ask of a file: its index at the front, and no edit list. An edit list is
 * how FFmpeg would say that the first picture and sound come a little after zero.
 */
const FOR_APPS = ["-movflags", "+faststart+negative_cts_offsets", "-use_editlist", "0"];
/**
 * AAC puts 1024 samples of silence before the sound, and only an edit list would skip them. They take the
 * place of the first 21 ms, so that all the rest stays with the picture.
 */
const EARLY = "atrim=start_sample=1024,asetpts=PTS-STARTPTS";

interface RenderInput {
  services: Services;
  doc: ProjectDoc;
  plan: ExportPlan;
  settings: ExportSettings;
  files: Record<string, SourceFile>;
  work: string;
  output: string;
  /** The encoder in this machine's graphics chip, if it has one. */
  chip: Promise<Chip | null>;
}

async function renderFile({ signal: jobSignal, progress }: JobContext, input: RenderInput) {
  const { services, doc, plan, settings, files, work, output } = input;
  const { ffmpeg, config } = services;
  const { size, fps, from, to } = plan;
  const { kind } = FORMATS[settings.format];
  const range = { startMs: (from * 1000) / fps, durationMs: ((to - from) * 1000) / fps };
  const renderWork = {
    programs: { FFMPEG_PATH: config.FFMPEG_PATH, FFPROBE_PATH: config.FFPROBE_PATH },
    ...{ doc, files, size, fps },
  };
  if (kind === "image") {
    const still = [{ from, to: from + 1, path: output }];
    const options = { signal: jobSignal, threads: 1, onFrames: () => {} };
    await renderParts({ ...renderWork, encoder: [] }, still, options);
    return;
  }

  // Sound and picture are made side by side. When one fails, the other stops.
  const failure = new AbortController();
  const signal = AbortSignal.any([jobSignal, failure.signal]);
  const together = async <T extends unknown[]>(steps: { [K in keyof T]: Promise<T[K]> }) => {
    for (const step of steps) step.catch((error) => failure.abort(error));
    const results = await Promise.allSettled(steps);
    jobSignal.throwIfAborted();
    failure.signal.throwIfAborted();
    return results.map((r) => (r as PromiseFulfilledResult<unknown>).value) as T;
  };

  const mix = join(work, "mix.wav");
  const makeSound = async (): Promise<Loudness | null> => {
    if (settings.format === "gif" || !hasSound(doc)) return null;
    return mixSound(ffmpeg, doc, files, {
      ...{ ...range, to: mix, signal },
      onProgress: kind === "audio" ? (done) => progress(done * 0.9, "Mixing sound") : undefined,
    });
  };
  const sound = (loudness: Loudness, early = false) => {
    const filters = finishSound(loudness, doc.audio.masterGainDb, settings.evenLoudness);
    return ["-af", early ? `${filters},${EARLY}` : filters, ...soundEncoder(settings)];
  };

  if (kind === "audio") {
    const loudness = await makeSound();
    if (!loudness) throw new PermanentError("This project has no sound to export.");
    await ffmpeg.run(["-i", mix, ...sound(loudness), output], { signal, timeoutMs: 2 * HOUR });
    return;
  }

  const makeParts = async (encoder: string[], name: string) => {
    const parts = split(plan, work, name);
    const missing: Part[] = [];
    for (const part of parts) if (!(await exists(part.path))) missing.push(part);
    let done = missing.reduce((left, p) => left - (p.to - p.from), to - from);
    const report = () => progress((done / (to - from)) * 0.95, "Rendering");
    report();
    const { threads, done: over } = await threadsWhenFree(size, {
      signal,
      onWait: () =>
        progress(
          done / (to - from),
          "Waiting for free memory. To go on now, cancel and choose a smaller size.",
        ),
    });
    await renderParts({ ...renderWork, encoder }, missing, {
      ...{ signal, threads },
      onFrames: (count) => {
        done += count;
        report();
      },
    }).finally(over);
    return parts;
  };
  const makePictures = async () => {
    const chip = isWorthChip(settings, size) && (await input.chip);
    if (chip) {
      try {
        return await makeParts(chipEncoder(chip, settings.quality, fps), `-${chip}`);
      } catch (err) {
        signal.throwIfAborted();
        // It has waited long enough, and software needs as much.
        if (err instanceof NoMemory) throw err;
        services.log.warn({ err, chip }, "hardware encoding failed, using software");
        // Software makes all parts again, and the disk may be what was full.
        for (const name of await readdir(work)) {
          if (name.includes(chip)) await rm(join(work, name), { force: true });
        }
      }
    }
    const perThread = Math.ceil(availableParallelism() / mostThreads());
    return makeParts(pictureEncoder(settings, plan, perThread), "");
  };

  const [loudness, parts] = await together<[Loudness | null, Part[]]>([
    makeSound(),
    makePictures(),
  ]);
  progress(0.95, "Putting it together");
  const list = join(work, "parts.txt");
  const lines = parts.map((p) => `file '${p.path}'\nduration ${(p.to - p.from) / fps}`);
  await writeFile(list, `ffconcat version 1.0\n${lines.join("\n")}\n`);
  const joined = ["-f", "concat", "-safe", "0", "-i", list];
  if (settings.format === "gif") {
    // In two runs, because one would keep every frame in memory until it knows all colours.
    const palette = join(work, "palette.png");
    const options = { signal, timeoutMs: HOUR };
    await ffmpeg.run([...joined, "-vf", "palettegen=stats_mode=diff", palette], options);
    const use = ["-lavfi", "paletteuse=dither=bayer:bayer_scale=4"];
    await ffmpeg.run([...joined, "-i", palette, ...use, output], options);
    return;
  }
  const isMp4 = settings.format === "mp4";
  const withSound = loudness
    ? ["-i", mix, "-map", "0:v", "-map", "1:a", ...sound(loudness, isMp4)]
    : [];
  await ffmpeg.run([...joined, ...withSound, "-c:v", "copy", ...(isMp4 ? FOR_APPS : []), output], {
    signal,
    timeoutMs: 2 * HOUR,
  });
}

/** `name` keeps parts of different encoders apart, because those cannot be joined. */
function split({ from, to, fps }: ExportPlan, work: string, name: string): Part[] {
  // Short videos get smaller parts, so that every thread has something to do. One thread
  // gets two, so that a second try has a finished part to go on from. Free memory has no say
  // here, or a second try would cut other parts.
  const seconds = Math.ceil((to - from) / fps / Math.max(2, mostThreads()));
  const length = Math.min(PART_SECONDS, Math.max(2, seconds)) * fps;
  const parts: Part[] = [];
  for (let start = from; start < to; start += length) {
    const end = Math.min(to, start + length);
    // VP9 fits in MP4 too, and MP4 keeps exact times.
    parts.push({ from: start, to: end, path: join(work, `part-${start}-${end}${name}.mp4`) });
  }
  return parts;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
