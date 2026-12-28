import { createHash } from "node:crypto";
import { rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  Film,
  type FilmInput,
  type FilmPlan,
  FPS,
  LOOK_VERSION,
  type PlannedShot,
  planFilm,
  SHAPES,
  type Voices,
} from "@picassio/scenes";
import { and, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { lockOwner } from "../db/client.ts";
import { jobs as jobTable } from "../db/schema.ts";
import { AppError, PlainError } from "../errors.ts";
import { type EnqueueInput, type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
import { seconds } from "../media/ffmpeg.ts";
import { DISK_FULL, ingest } from "../media/ingest.ts";
import type { Services } from "../services.ts";
import { newWork } from "../work.ts";
import { openCamera, type Size } from "./browser.ts";
import { type Broken, watch } from "./watch.ts";

export const FILM_JOB = "scene.film";
/** Drawn at this part of the full size, then made larger. Blocks lose nothing by it, and time is halved. */
const DRAWN = 2 / 3;
const DRAFT_HIGH = 640;
/** So that all browsers have work until the end, and each piece can start by itself. */
const PIECE_FRAMES = 36;
const LONGEST_MS = 45 * 60_000;
const BYTES_A_SECOND = 1_200_000;
/** Films of one person that wait or are made at the same time. */
const MOST_FILMS = 4;
/** After the first, one more. */
const TRIES = 2;
/** Of the time, what the draft takes. */
const DRAFT_PART = 0.2;

/** Stays with the video, so that the scene can be changed and filmed again. */
export interface FilmedScene {
  name: string;
  film: FilmInput;
  voices: Voices;
  /** For each shot, what it was drawn from. The same again needs no drawing. */
  shots: { hash: string; frames: number }[];
  /** The video from before a change. Shots that are the same are taken from it. */
  before?: string;
  /** Only the small one is there yet. */
  draft?: boolean;
  /** What a viewer would see go wrong in it, also after it was drawn a second time. */
  broken?: string[];
  /** Another video of the scene took its place. */
  old?: boolean;
}
export const sceneOf = ({ generation }: Pick<Asset, "generation">) =>
  generation?.scene as FilmedScene | undefined;

export const hashOfShot = (shot: PlannedShot, shape: Film["shape"]) => {
  // Where it is in the film changes nothing but the weather, and that a cut hides.
  const { from: _, ...drawn } = shot;
  return createHash("sha256")
    .update(JSON.stringify([LOOK_VERSION, shape, drawn]))
    .digest("hex")
    .slice(0, 24);
};

/** Whether a film shows exactly this. Then only its sound and words can be different. */
export const isFilmed = (asset: Asset, { shots, shape }: FilmPlan) => {
  const about = sceneOf(asset);
  if (!about || asset.status !== "ready" || asset.error) return false;
  const now = shots.map((shot) => hashOfShot(shot, shape));
  return JSON.stringify(now) === JSON.stringify(about.shots.map((shot) => shot.hash));
};

interface Place {
  ownerId: string;
  projectId: string;
}
/** Puts the filming of a scene in the queue. Its video is in the project at once, not yet ready. */
export async function startFilming(
  services: Services,
  place: Place,
  scene: { name: string; film: FilmInput; voices: Voices; before?: Asset },
): Promise<Asset> {
  const { assets, database, jobs } = services;
  const { ownerId, projectId } = place;
  const { plan } = planFilm(Film.parse(scene.film), scene.voices);
  const what = { name: scene.name, projectId };
  const same = await jobs.unfinished({ type: FILM_JOB, ownerId, payload: what });
  // What it is filming has changed.
  if (same) await jobs.cancel(same.id, ownerId).catch(() => {});
  await checkMayFilm(services, ownerId);
  const before = scene.before && sceneOf(scene.before);
  const about: FilmedScene = {
    ...{ name: scene.name, film: scene.film, voices: scene.voices },
    shots: plan.shots.map((shot) => ({ hash: hashOfShot(shot, plan.shape), frames: shot.frames })),
    // A draft is small, so nothing can be taken from it.
    ...(before &&
      !before.draft &&
      scene.before!.status === "ready" && { before: scene.before!.id }),
  };
  const asset = await assets.createIfItFits({
    ...{ ownerId, projectId, kind: "video", name: scene.film.title, status: "processing" },
    ...{ source: "generated", mime: "video/mp4", fps: FPS, ...SHAPES[plan.shape] },
    sizeBytes: Math.round(plan.seconds * BYTES_A_SECOND),
    durationMs: Math.round(plan.seconds * 1000),
    generation: { scene: about },
  });
  await database.db.transaction((tx) => jobs.enqueue(filmJob(place, asset.id, scene.name), tx));
  return asset;
}

const filmJob = ({ ownerId, projectId }: Place, assetId: string, name: string): EnqueueInput => ({
  ...{ type: FILM_JOB, ownerId, projectId, maxAttempts: TRIES },
  payload: { assetId, name, projectId },
});

/** Films once more what failed or was stopped. The video keeps its place on the timeline. */
export async function filmAgain(
  services: Services,
  assetId: string,
  ownerId: string,
): Promise<Asset> {
  const { assets, database, jobs } = services;
  const asset = await assets.getToEdit(assetId, ownerId);
  const { projectId, status, error } = asset;
  const about = sceneOf(asset);
  if (!about || !projectId || !error) {
    throw new AppError(409, "not_failed", "Only a film that failed can be filmed again.");
  }
  await checkMayFilm(services, ownerId);
  return database.db.transaction(async (tx) => {
    // Pressed twice, it is filmed once.
    await lockOwner(tx, ownerId);
    const isGoing = await jobs.unfinished({ type: FILM_JOB, ownerId, payload: { assetId } }, tx);
    if (isGoing) return asset;
    await jobs.enqueue(filmJob({ ownerId, projectId }, assetId, about.name), tx);
    const change = { error: null, ...(status === "failed" && { status: "processing" as const }) };
    return assets.update(assetId, change, tx);
  });
}

async function checkMayFilm(services: Services, ownerId: string) {
  if ((await otherFilms(services, ownerId)) >= MOST_FILMS) {
    const text = `${MOST_FILMS} films are being made or wait for you already. Wait for one of them, or stop it.`;
    throw new AppError(429, "too_many_films", text);
  }
  const most = services.config.SCENES_MINUTES_A_DAY;
  if ((await minutesToday(services, ownerId)) < most) return;
  const text = `This server films ${most} minutes a day for each person, and today's are used up. Try again tomorrow.`;
  throw new AppError(429, "enough_today", text);
}

/** How many films this person has that are not finished, besides the one of this video. */
export const otherFilms = ({ database }: Services, ownerId: string, assetId = "") =>
  database.db.$count(
    jobTable,
    and(
      ...[eq(jobTable.ownerId, ownerId), eq(jobTable.type, FILM_JOB)],
      ...[inArray(jobTable.status, ["queued", "running"]), eq(jobTable.cancelRequested, false)],
      ne(sql`${jobTable.payload}->>'assetId'`, assetId),
    ),
  );

/** How long this server has filmed for a person in the last day. */
async function minutesToday({ database }: Services, ownerId: string) {
  const { startedAt, finishedAt } = jobTable;
  const [row] = await database.db
    .select({
      minutes: sql<number>`coalesce(sum(extract(epoch from
        coalesce(${finishedAt}, now()) - ${startedAt})), 0)::float8 / 60`,
    })
    .from(jobTable)
    .where(
      and(
        ...[eq(jobTable.ownerId, ownerId), eq(jobTable.type, FILM_JOB)],
        gt(startedAt, sql`now() - interval '1 day'`),
      ),
    );
  return row!.minutes;
}

/** Films a scene: first small and fast, so that it can be watched, then in full. */
export async function filmScene(
  services: Services,
  { job, signal: jobSignal, progress }: JobContext,
) {
  const { assets } = services;
  const { assetId } = job.payload as { assetId: string };
  const asset = await assets.forCleanUp(assetId);
  const about = asset && sceneOf(asset);
  if (!about || asset.deletedAt) throw new PermanentError("This video was deleted.");
  const { plan } = planFilm(Film.parse(about.film), about.voices);
  const { width, height } = SHAPES[plan.shape];
  const signal = AbortSignal.any([jobSignal, AbortSignal.timeout(LONGEST_MS)]);
  const work = await newWork(services, "scene", asset);
  const store = async (path: string, again: boolean) => {
    const sizeBytes = (await stat(path)).size;
    await assets.update(assetId, { sizeBytes });
    await ingest(services, {
      job: { ...job, payload: { assetId, path, again } },
      ...{ signal, progress: () => {} },
    });
  };
  try {
    const kept = await keptShots(services, about, join(work, "before.mp4"), signal);
    /** What is wrong in the draft too is in the scene itself, and drawing it again would not help. */
    let early: Broken[] = [];
    // What was filmed before is there in full size, so a small one first would only be worse.
    if (!asset.files.original && !kept) {
      const size = sizeAt(plan.shape, DRAFT_HIGH);
      const path = await draw(
        ...([services, plan, size, size, join(work, "draft"), signal] as const),
        (part) => progress(part * DRAFT_PART, "Filming a quick draft"),
        undefined,
        2,
      );
      early = await watch(services, path, plan, signal);
      const now = { ...about, draft: true, broken: early.map(({ what }) => what) };
      await assets.update(assetId, { generation: { scene: now } });
      await store(path, false);
    }
    const size = sizeAt(plan.shape, height * DRAWN);
    const inFull = (name: string, from?: Kept) =>
      draw(
        ...([services, plan, size, { ...size, width, height }, join(work, name), signal] as const),
        (part) =>
          progress(
            DRAFT_PART + part * (0.97 - DRAFT_PART),
            from ? "Filming what changed" : "Filming in full size. You can watch the draft",
          ),
        from,
      );
    let path = await inFull("full", kept);
    let broken = await watch(services, path, plan, signal);
    const again = broken.filter(({ shot }) => !early.some((one) => one.shot === shot));
    if (again.length) {
      services.log.warn({ asset: assetId, broken: again }, "a film is drawn again in part");
      const bad = new Set(again.map(({ shot }) => shot));
      const good = plan.shots.filter(({ id }) => !bad.has(id) && !bad.has(undefined));
      const at = new Map(good.map((shot) => [hashOfShot(shot, plan.shape), shot.from]));
      path = await inFull("again", at.size ? { path, at } : undefined);
      broken = await watch(services, path, plan, signal);
    }
    await store(path, !kept || !!asset.files.original);
    const done = { ...about, draft: undefined, broken: broken.map(({ what }) => what) };
    await assets.update(assetId, { generation: { scene: done } });
    // Its shots are in the new one. It goes when no undo needs it any more.
    const old = about.before && (await assets.forCleanUp(about.before));
    if (old)
      await assets.update(old.id, { generation: { scene: { ...sceneOf(old)!, old: true } } });
    return { assetId };
  } catch (error) {
    if (jobSignal.aborted) throw jobSignal.reason;
    if (signal.aborted)
      throw new PermanentError("This scene takes too long to film. Make it shorter.");
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw new PlainError(DISK_FULL);
    if (error instanceof AppError) throw new PermanentError(error.message);
    if (error instanceof PlainError) throw error;
    services.log.warn({ err: error, asset: assetId }, "filming a scene failed");
    throw new PlainError("The scene could not be filmed.");
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export function sizeAt(shape: Film["shape"], high: number): Size {
  const { width, height } = SHAPES[shape];
  const even = (n: number) => Math.round(n / 2) * 2;
  return { width: even((high * width) / height), height: even(high), shape };
}

/** What is left of a film that did not become one. */
export async function filmStopped({ assets }: Services, job: Job) {
  const { assetId } = job.payload as { assetId: string };
  const asset = await assets.forCleanUp(assetId);
  const about = asset && sceneOf(asset);
  if (!about) return;
  const failed =
    job.attempts > job.maxAttempts
      ? "The server stopped again and again while it was filming."
      : (job.error ?? "Filming failed.");
  const why = job.status === "cancelled" ? "Filming was stopped." : failed;
  if (asset.status !== "ready") {
    await assets.update(assetId, {
      ...{ status: "failed", error: `${why} Film it again.`, files: {}, sizeBytes: 0 },
    });
    await assets.removeImported(assetId);
    return;
  }
  if (!about.draft) return;
  const error = `${why} Only the small draft is there. Film it again for the full size.`;
  // It stays a draft, so that the next film takes no small pictures from it.
  await assets.update(assetId, { error });
}

interface Piece {
  /** Which shot, and which of its frames. */
  i: number;
  from: number;
  to: number;
  /** Where it starts in the film from before. */
  old?: number;
}
interface Kept {
  path: string;
  /** Where each shot starts in it, by what the shot was drawn from. */
  at: Map<string, number>;
}
async function keptShots(
  { assets, storage }: Services,
  { before, shots }: FilmedScene,
  path: string,
  signal: AbortSignal,
): Promise<Kept | undefined> {
  const old = before ? await assets.forCleanUp(before) : undefined;
  const scene = old && sceneOf(old);
  if (!scene || !old.files.original || old.status !== "ready") return;
  const at = new Map<string, number>();
  let from = 0;
  for (const { hash, frames } of scene.shots) {
    at.set(hash, from);
    from += frames;
  }
  if (!shots.some(({ hash }) => at.has(hash))) return;
  await storage.getFile(old.files.original, path, signal);
  return { path, at };
}

/** Draws all shots in several browsers at once, and joins them. Answers with the file. */
export async function draw(
  { config, ffmpeg }: Pick<Services, "config" | "ffmpeg">,
  { shots, shape }: FilmPlan,
  drawn: Size,
  shown: Size,
  path: string,
  jobSignal: AbortSignal,
  onPart: (part: number) => void,
  kept?: Kept,
  /** Draws only every so many frames, for a draft. */
  every = 1,
): Promise<string> {
  const failure = new AbortController();
  const signal = AbortSignal.any([jobSignal, failure.signal]);
  const pieces = shots.flatMap((shot, i): Piece[] => {
    const old = kept?.at.get(hashOfShot(shot, shape));
    if (old !== undefined) return [{ i, from: 0, to: shot.frames, old }];
    const count = Math.ceil(shot.frames / PIECE_FRAMES);
    const cut = (n: number) => Math.round((shot.frames * n) / count);
    return Array.from({ length: count }, (_, n) => ({ i, from: cut(n), to: cut(n + 1) }));
  });
  const files = pieces.map((_, n) => `${path}-${n}.mp4`);
  const total = pieces.reduce((sum, { from, to }) => sum + to - from, 0);
  let done = 0;
  const say = (frames: number) => {
    done += frames;
    onPart(done / total);
  };
  const isLarger = shown.height !== drawn.height;
  const look = `${isLarger ? `scale=${shown.width}:${shown.height}:flags=lanczos:` : "scale="}in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p`;
  const encode = (to: string) => [
    ...["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", isLarger ? "17" : "22"],
    // Without pictures that need later ones, a shot can be cut out again exactly.
    ...["-bf", "0", "-threads", "2", "-color_range", "tv", "-colorspace", "bt709"],
    ...["-color_primaries", "bt709", "-color_trc", "bt709", "-video_track_timescale", "12288", to],
  ];
  const toDraw = pieces.map((_, n) => n).filter((n) => pieces[n]!.old === undefined);
  const film = async () => {
    const camera = await openCamera(config, signal);
    try {
      await camera.open(shots, drawn);
      for (let n = toDraw.shift(); n !== undefined; n = toDraw.shift()) {
        const { i, from, to } = pieces[n]!;
        const input = [
          "-f",
          "image2pipe",
          "-c:v",
          "mjpeg",
          "-framerate",
          String(FPS / every),
          "-i",
          "pipe:0",
        ];
        await ffmpeg.run(
          [
            ...input,
            "-vf",
            look,
            "-r",
            String(FPS),
            "-frames:v",
            String(to - from),
            ...encode(files[n]!),
          ],
          {
            signal,
            write: async (stdin) => {
              for (let frame = from; frame < to; frame += every) {
                const picture = await camera.picture(i, frame);
                if (!stdin.write(picture)) await drained(stdin);
                say(Math.min(every, to - frame));
              }
              stdin.end();
            },
          },
        );
      }
      if (camera.problems.length)
        throw new Error([...new Set(camera.problems)].slice(0, 5).join("\n"));
    } finally {
      await camera.close();
    }
  };
  const copy = async () => {
    for (const [n, { old, to }] of pieces.entries()) {
      if (old === undefined) continue;
      const cut = ["-ss", seconds((old * 1000) / FPS), "-i", kept!.path, "-frames:v", String(to)];
      await ffmpeg.run(
        [...cut, "-an", "-c", "copy", "-video_track_timescale", "12288", files[n]!],
        { signal },
      );
      say(to);
    }
  };
  const browsers = Math.min(config.SCENES_BROWSERS, toDraw.length);
  const working = [copy(), ...Array.from({ length: browsers }, film)];
  for (const one of working) one.catch((error) => failure.abort(error));
  await Promise.allSettled(working);
  jobSignal.throwIfAborted();
  failure.signal.throwIfAborted();
  const list = `${path}.txt`;
  await writeFile(list, files.map((file) => `file '${file}'`).join("\n"));
  const whole = `${path}.mp4`;
  const joined = [
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    list,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
  ];
  await ffmpeg.run([...joined, whole], { signal });
  await Promise.all(files.map((file) => rm(file, { force: true })));
  return whole;
}

const drained = (stream: NodeJS.WritableStream) =>
  new Promise<void>((resolve) => {
    const go = () => {
      stream.off("drain", go);
      stream.off("close", go);
      resolve();
    };
    stream.on("drain", go);
    stream.on("close", go);
  });
