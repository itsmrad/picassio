import { newId } from "@picassio/core";
import { and, asc, desc, eq } from "drizzle-orm";
import { may, requireRight } from "../access/project.ts";
import { type FilmShot, films, filmTakes } from "../db/schema.ts";
import type { Services } from "../services.ts";
import { hashOf, type Made, SIZES } from "./index-page.ts";

export type Film = typeof films.$inferSelect;
export type Take = typeof filmTakes.$inferSelect;
export const TAKE_JOB = "film.take";

type Needs = Pick<Services, "database">;
interface Place {
  ownerId: string;
  projectId: string;
}

/** The newest first. */
export const listFilms = ({ database }: Needs, { ownerId, projectId }: Place): Promise<Film[]> =>
  database.db
    .select()
    .from(films)
    .where(and(eq(films.projectId, projectId), may(ownerId, "read", films.projectId)))
    .orderBy(desc(films.updatedAt), films.name);

// shortcut: two answers that write the same film at once keep the shots of the last one, until films
// are edited by several people. Then save shot by shot.
export const saveFilm = (
  { database, events }: Pick<Services, "database" | "events">,
  { ownerId, projectId }: Place,
  { name, shape, shared, shots }: Pick<Film, "name" | "shape" | "shared" | "shots">,
): Promise<Film> =>
  database.db.transaction(async (tx) => {
    await requireRight(tx, ownerId, projectId, "edit");
    const [saved] = await tx
      .insert(films)
      .values({ id: newId("flm"), projectId, name, shape, shared, shots })
      .onConflictDoUpdate({
        target: [films.projectId, films.name],
        set: { shape, shared, shots, updatedAt: new Date() },
      })
      .returning();
    await events.publish({ ownerId, projectId, type: "films", data: {} }, tx);
    return saved!;
  });

/**
 * Keeps what looking at shots or placing them found out. That takes minutes, and somebody may have changed
 * the film meanwhile, so nothing else of it is written, and nothing about a page that is another one now.
 */
export const noteShots = (
  { database, events }: Pick<Services, "database" | "events">,
  { ownerId, projectId }: Place,
  { id }: Film,
  shots: FilmShot[],
): Promise<void> =>
  database.db.transaction(async (tx) => {
    await requireRight(tx, ownerId, projectId, "edit");
    const [now] = await tx.select().from(films).where(eq(films.id, id)).for("update");
    const noted = now?.shots.map((shot) => {
      const news = shots.find((one) => one.id === shot.id && one.page === shot.page);
      if (!news) return shot;
      const { seen, picture, draws, placed } = news;
      return { ...shot, seen, picture, draws, placed };
    });
    await tx.update(films).set({ shots: noted, updatedAt: new Date() }).where(eq(films.id, id));
    await events.publish({ ownerId, projectId, type: "films", data: {} }, tx);
  });

/** Every version of the shots of a film that was filmed, the oldest first. */
export const takesOf = ({ database }: Needs, film: Film): Promise<Take[]> =>
  database.db
    .select()
    .from(filmTakes)
    .where(eq(filmTakes.filmId, film.id))
    .orderBy(asc(filmTakes.createdAt), asc(filmTakes.id));

/** Begins to film a shot. Its video is among the project's files at once, and gets ready like an upload. */
export const startTake = (
  { assets, database, jobs }: Pick<Services, "assets" | "database" | "jobs">,
  { ownerId, projectId }: Place,
  film: Film,
  shotId: string,
  made: Made,
): Promise<Take> =>
  database.db.transaction(async (tx) => {
    const asset = await assets.create(
      {
        ...{ ownerId, projectId, name: `${film.name}: ${shotId}`, kind: "video" },
        ...{ mime: "video/mp4", status: "processing", source: "generated", sizeBytes: 0 },
        ...{ durationMs: Math.round(made.duration * 1000), ...SIZES[made.shape] },
      },
      tx,
    );
    const [take] = await tx
      .insert(filmTakes)
      .values({
        ...{ id: newId("tak"), filmId: film.id, shotId, assetId: asset.id },
        ...{ hash: hashOf(made), made },
      })
      .returning();
    const payload = { assetId: asset.id };
    await jobs.enqueue({ type: TAKE_JOB, ownerId, projectId, payload }, tx);
    return take!;
  });

export const takeOfAsset = async ({ database }: Needs, assetId: string) =>
  (await database.db.select().from(filmTakes).where(eq(filmTakes.assetId, assetId)))[0];

/** How far the shots are that are being filmed, by their file. */
export async function filming({ jobs }: Pick<Services, "jobs">, { ownerId, projectId }: Place) {
  const working = (await jobs.list(ownerId, projectId, TAKE_JOB)).filter(({ status }) =>
    ["queued", "running"].includes(status),
  );
  return new Map(working.map((job) => [job.payload.assetId as string, job]));
}
