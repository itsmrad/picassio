import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetRef, Op } from "@picassio/core";
import { and, eq } from "drizzle-orm";
import { Assets } from "../src/assets/service.ts";
import { jobs, projects, sceneStills } from "../src/db/schema.ts";
import { ingest } from "../src/media/ingest.ts";
import { FILM_JOB } from "../src/scenes/film.ts";
import type { Services } from "../src/services.ts";
import { shownJob } from "../src/shown.ts";

/** Filming takes minutes and a browser on the server, so a test says how far it is. */
export interface FilmNews {
  progress: number;
  message: string;
  leftMs: number | null;
  /** Where the shot begins that is being drawn. */
  atMs?: number;
  /** The small film is there. */
  draft?: boolean;
  done?: boolean;
}
export interface AnswerNews {
  message: string;
  leftMs: number;
  shots: number;
}

/** The shots, the draft, and the film differ in color, so a test sees which one is shown. */
const SHOTS = ["red", "blue"];
const DRAFT = "green";
const FILM = "yellow";
const SECONDS = 4;
const SCENE = "bowl";
const news = new Map<string, FilmNews>();

/** Stands in for the job that films. */
export function films(services: Services) {
  services.jobs.handle(FILM_JOB, async (context) => {
    const { job, signal, progress } = context;
    const { assetId } = job.payload as { assetId: string };
    const work = await mkdtemp(join(tmpdir(), "picassio-film-"));
    const store = async (color: string, again: boolean) => {
      const path = join(work, `${color}.mp4`);
      const source = `color=${color}:s=180x320:r=30:d=${SECONDS}`;
      await services.ffmpeg.run(["-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", path]);
      const payload = { assetId, path, again };
      await ingest(services, { ...context, job: { ...job, payload }, progress: () => {} });
    };
    let drafted = false;
    for (;;) {
      signal.throwIfAborted();
      const now = news.get(job.projectId!)!;
      const { leftMs, atMs = 0 } = now;
      progress(now.progress, now.message, { leftMs, result: { atMs } });
      if (now.draft && !drafted) {
        drafted = true;
        await store(DRAFT, false);
      }
      if (now.done) {
        await store(FILM, true);
        return { assetId };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });
}

export async function filmNews(services: Services, projectId: string, now: FilmNews) {
  const isNew = !news.has(projectId);
  news.set(projectId, now);
  if (!isNew) return;
  const ownerId = await ownerOf(services, projectId);
  const stills = await lookAt(services, projectId, SHOTS.length);
  const asset = await services.assets.create({
    ...{ ownerId, projectId, kind: "video", name: "The bowl", status: "processing" },
    ...{ source: "generated", mime: "video/mp4", fps: 30, width: 180, height: 320 },
    durationMs: SECONDS * 1000,
    generation: { scene: { stills: stills.map((still, i) => ({ atMs: i * 1000, still })) } },
  });
  const clip = { type: "video", id: "clip_film", assetId: asset.id, startMs: 0 };
  await services.projects.commit({
    ...{ projectId, ownerId, author: "user", label: "Add the film" },
    ops: [
      { type: "asset.add", asset: AssetRef.parse(Assets.ref(asset)) },
      { type: "clip.add", trackId: "trk_main", clip: { ...clip, durationMs: SECONDS * 1000 } },
    ].map((op) => Op.parse(op)),
  });
  const payload = { assetId: asset.id, name: SCENE };
  await services.jobs.enqueue({ type: FILM_JOB, ownerId, projectId, payload });
}

/** As if the answer that is being written had just looked at some shots. */
export async function tellAnswer(
  services: Services,
  projectId: string,
  { message, leftMs, shots }: AnswerNews,
) {
  const { db } = services.database;
  const stills = await lookAt(services, projectId, shots);
  const [job] = await db
    .update(jobs)
    .set({ message, result: { stills }, readyAt: new Date(Date.now() + leftMs) })
    .where(
      and(eq(jobs.projectId, projectId), eq(jobs.type, "chat.turn"), eq(jobs.status, "running")),
    )
    .returning();
  if (!job) throw new Error("No answer is being written.");
  const { ownerId } = job;
  await services.events.live({ ownerId, projectId, type: "job", data: shownJob(job) });
}

/** Keeps a picture of the first shots, and answers where they are. */
async function lookAt({ database, ffmpeg }: Services, projectId: string, count: number) {
  const updatedAt = new Date();
  const kept: string[] = [];
  for (const color of SHOTS.slice(0, count)) {
    const source = `color=${color}:s=180x320`;
    const as = ["-frames:v", "1", "-f", "mjpeg", "pipe:1"];
    const { stdout } = await ffmpeg.run(["-f", "lavfi", "-i", source, ...as]);
    const picture = stdout.toString("base64");
    await database.db
      .insert(sceneStills)
      .values({ projectId, scene: SCENE, shot: color, picture, updatedAt })
      .onConflictDoNothing();
    kept.push(`${SCENE}/${color}?at=${updatedAt.getTime()}`);
  }
  return kept;
}

async function ownerOf({ database }: Services, projectId: string) {
  const [project] = await database.db
    .select({ ownerId: projects.ownerId })
    .from(projects)
    .where(eq(projects.id, projectId));
  return project!.ownerId;
}
