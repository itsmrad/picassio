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
import { and, eq, gt, sql } from "drizzle-orm";
import type { Asset } from "../assets/service.ts";
import { jobs as jobTable } from "../db/schema.ts";
import { AppError, PlainError } from "../errors.ts";
import { type Job, type JobContext, PermanentError } from "../jobs/queue.ts";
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
/** Of the time, what the draft takes. */
const DRAFT_PART = 0.2;

/** Stays with the video, so that the scene can be changed and filmed again. */
export interface FilmedScene {
  name: string;
  film: FilmInput;
  voices: Voices;
  /** For each shot, what it was drawn from. The same again needs no drawing. */
  shots: { hash: string; frames: number }[];
  /** Where a picture of each shot is, to look at until the film is there. */
  stills?: { atMs: number; still: string }[];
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

const startOf = ({ from }: PlannedShot) => Math.round((from * 1000) / FPS);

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

/** Puts the filming of a scene in the queue. Its video is in the project at once, not yet ready. */
export async function startFilming(
  services: Services,
  place: { ownerId: string; projectId: string },
  scene: { name: string; film: FilmInput; voices: Voices; before?: Asset },
): Promise<Asset> {
  const { assets, config, database, jobs, scenes } = services;
  const { ownerId, projectId } = place;
  const { plan } = planFilm(Film.parse(scene.film), scene.voices);
  const going = await jobs.unfinished({ type: FILM_JOB, ownerId, payload: {} });
  if (going) {
    const isSame = going.projectId === projectId && going.payload.name === scene.name;
    if (!isSame) {
      const text = "Another scene is being filmed for you. Wait for it with progress, or stop it.";
      throw new AppError(429, "one_at_a_time", text);
    }
    // What it is filming has changed.
    await jobs.cancel(going.id, ownerId).catch(() => {});
  }
  const used = await minutesToday(services, ownerId);
  if (used >= config.SCENES_MINUTES_A_DAY) {
    const text = `This server films ${config.SCENES_MINUTES_A_DAY} minutes a day for each person, and today's are used up. Try again tomorrow.`;
    throw new AppError(429, "enough_today", text);
  }
  const before = scene.before && sceneOf(scene.before);
  const stills = await scenes.stills(projectId, scene.name);
  const about: FilmedScene = {
    ...{ name: scene.name, film: scene.film, voices: scene.voices },
    shots: plan.shots.map((shot) => ({ hash: hashOfShot(shot, plan.shape), frames: shot.frames })),
    stills: plan.shots.flatMap((shot) => {
      const still = stills.get(shot.id);
      return still ? [{ atMs: startOf(shot), still }] : [];
    }),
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
  const payload = { assetId: asset.id, name: scene.name };
  await database.db.transaction((tx) =>
    jobs.enqueue({ type: FILM_JOB, ownerId, projectId, payload, maxAttempts: 2 }, tx),
  );
  return asset;
}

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
  /** With the shot that is drawn, so that people see its picture. */
  const say = (share: number, said: string, shot: number) =>
    progress(share, said, { result: { atMs: startOf(plan.shots[shot]!) } });
  try {
    const kept = await keptShots(services, about, join(work, "before.mp4"), signal);
    /** What is wrong in the draft too is in the scene itself, and drawing it again would not help. */
    let early: Broken[] = [];
    // What was filmed before is there in full size, so a small one first would only be worse.
    if (!asset.files.original && !kept) {
      const size = sizeAt(plan.shape, DRAFT_HIGH);
      const path = await draw(
        ...([services, plan, size, size, join(work, "draft"), signal] as const),
        (part, shot) => say(part * DRAFT_PART, "Filming a quick draft", shot),
        undefined,
        2,
      );
      progress(DRAFT_PART, "Checking the draft");
      early = await watch(services, path, plan, signal);
      const now = { ...about, draft: true, broken: early.map(({ what }) => what) };
      await assets.update(assetId, { generation: { scene: now } });
      await store(path, false);
    }
    const size = sizeAt(plan.shape, height * DRAWN);
    const inFull = (name: string, said: string, from?: Kept) =>
      draw(
        ...([services, plan, size, { ...size, width, height }, join(work, name), signal] as const),
        (part, shot) => say(DRAFT_PART + part * (0.97 - DRAFT_PART), said, shot),
        from,
      );
    let path = kept
      ? await inFull("full", "Filming what changed", kept)
      : await inFull("full", "Filming in full size. You can watch the draft");
    let broken = await watch(services, path, plan, signal);
    const again = broken.filter(({ shot }) => !early.some((one) => one.shot === shot));
    if (again.length) {
      services.log.warn({ asset: assetId, broken: again }, "a film is drawn again in part");
      const bad = new Set(again.map(({ shot }) => shot));
      const good = plan.shots.filter(({ id }) => !bad.has(id) && !bad.has(undefined));
      const at = new Map(good.map((shot) => [hashOfShot(shot, plan.shape), shot.from]));
      path = await inFull(
        "again",
        "Filming some shots once more",
        at.size ? { path, at } : undefined,
      );
      broken = await watch(services, path, plan, signal);
    }
    progress(0.97, "Saving the film");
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
    throw new PlainError("The scene could not be filmed. Please try again.");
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
  const why =
    job.status === "cancelled" ? "Filming was stopped." : (job.error ?? "Filming failed.");
  if (asset.status !== "ready") {
    await assets.update(assetId, { status: "failed", error: why, files: {}, sizeBytes: 0 });
    await assets.removeImported(assetId);
    return;
  }
  if (!about.draft) return;
  const error = `${why} Only the small draft is there. Film the scene again for the full size.`;
  await assets.update(assetId, { error, generation: { scene: { ...about, draft: undefined } } });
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
  /** Also called with the newest shot that is being drawn. */
  onPart: (part: number, shot: number) => void,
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
  // What is copied takes no time, so it says nothing about how fast it goes.
  const total = pieces.reduce(
    (sum, { from, to, old }) => sum + (old === undefined ? to - from : 0),
    0,
  );
  let done = 0;
  /** The browsers take the pieces in order, so this only goes up. */
  let newest = 0;
  const say = (frames: number) => {
    done += frames;
    onPart(done / total, newest);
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
        newest = i;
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
