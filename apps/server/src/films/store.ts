import { newId } from "@picassio/core";
import { and, asc, desc, eq, getTableColumns, isNull, ne, sql } from "drizzle-orm";
import { may, requireRight } from "../access/project.ts";
import type { Db, Tx } from "../db/client.ts";
import { assets as assetTable, type FilmShot, films, filmTakes } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { hashOf, type Made, SIZES } from "./index-page.ts";

export type Film = typeof films.$inferSelect;
/** Without what it was made from, which can be long. `madeFor` reads that. */
export type Take = Omit<typeof filmTakes.$inferSelect, "made">;
const { made: _, ...TAKE } = getTableColumns(filmTakes);
export const TAKE_JOB = "film.take";
const MOST_FILMS = 20;

type Needs = Pick<Services, "database">;
type Changes = Pick<Services, "database" | "events">;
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

type Draft = Pick<Film, "shape" | "shared" | "shots" | "moved">;

/**
 * Changes a film as it is at this moment, while nobody else can. Several answers and programs may
 * write, look at, and film the same one.
 */
export const changeFilm = (
  { database, events }: Changes,
  { ownerId, projectId }: Place,
  name: string,
  change: (film: Film, tx: Tx) => Promise<Partial<Draft>>,
): Promise<Film> =>
  database.db.transaction(async (tx) => {
    await requireRight(tx, ownerId, projectId, "edit");
    const empty = { id: newId("flm"), projectId, name, shape: "9:16" as const, shots: [] };
    await tx.insert(films).values(empty).onConflictDoNothing();
    if ((await tx.$count(films, eq(films.projectId, projectId))) > MOST_FILMS)
      throw new AppError(422, "too_much", `A project has at most ${MOST_FILMS} films. Change one.`);
    const isIt = and(eq(films.projectId, projectId), eq(films.name, name));
    const [film] = await tx.select().from(films).where(isIt).for("update");
    const [saved] = await tx
      .update(films)
      .set({ ...(await change(film!, tx)), updatedAt: new Date() })
      .where(isIt)
      .returning();
    await events.publish({ ownerId, projectId, type: "films", data: {} }, tx);
    return saved!;
  });

/** Notes something about one shot. All else in the film stays as others have written it meanwhile. */
export const noteShot = (needs: Changes, place: Place, film: string, id: string, note: Note) =>
  changeFilm(needs, place, film, async ({ shots }) => ({
    shots: shots.map((shot) => (shot.id === id ? { ...shot, ...note } : shot)),
  }));
type Note = Partial<Pick<FilmShot, "seen" | "picture" | "draws" | "placed">>;

/** Every version of the shots of a film that was filmed, the oldest first. */
export const takesOf = (db: Db | Tx, film: Film): Promise<Take[]> =>
  db
    .select(TAKE)
    .from(filmTakes)
    .where(eq(filmTakes.filmId, film.id))
    .orderBy(asc(filmTakes.createdAt), asc(filmTakes.id));

/** The files of those that have the figures and the shape that the film has now. */
export const fittingTakes = async (db: Db, { id, shared, shape }: Film): Promise<Set<string>> => {
  const { made, filmId, assetId } = filmTakes;
  const fits = [eq(sql`${made}->>'shared'`, shared), eq(sql`${made}->>'shape'`, shape)];
  const takes = await db
    .select({ assetId })
    .from(filmTakes)
    .where(and(eq(filmId, id), ...fits));
  return new Set(takes.map((take) => take.assetId));
};

/**
 * Begins to film a shot. Its video is among the project's files at once, and gets ready like an upload.
 * If this version is filmed already, or somebody else is filming it, that one is the answer.
 */
export const startTake = (
  { assets, database, jobs }: Pick<Services, "assets" | "database" | "jobs">,
  { ownerId, projectId }: Place,
  film: Film,
  { shotId, made, runId }: { shotId: string; made: Made; runId?: string },
): Promise<Take> =>
  database.db.transaction(async (tx) => {
    // Whoever asks for the same version at this moment waits here, and then finds ours.
    await tx.select({ id: films.id }).from(films).where(eq(films.id, film.id)).for("update");
    const hash = hashOf(made);
    const isIt = and(
      ...[eq(filmTakes.filmId, film.id), eq(filmTakes.shotId, shotId), eq(filmTakes.hash, hash)],
      ...[isNull(assetTable.deletedAt), ne(assetTable.status, "failed")],
    );
    const [known] = await tx
      .select(TAKE)
      .from(filmTakes)
      .innerJoin(assetTable, eq(assetTable.id, filmTakes.assetId))
      .where(isIt)
      .orderBy(desc(filmTakes.createdAt))
      .limit(1);
    if (known) return known;
    // How large it gets is not known yet, but whoever is full hears it before the filming.
    await assets.checkRoom(ownerId, 1, tx);
    const asset = await assets.create(
      {
        ...{ ownerId, projectId, name: `${film.name}: ${shotId}`, kind: "video" },
        ...{ mime: "video/mp4", status: "processing", source: "generated", sizeBytes: 0 },
        ...{ durationMs: Math.round(made.duration * 1000), ...SIZES[made.shape] },
      },
      tx,
    );
    const values = { id: newId("tak"), filmId: film.id, shotId, assetId: asset.id, hash, made };
    const [take] = await tx.insert(filmTakes).values(values).returning(TAKE);
    const payload = { assetId: asset.id, ...(runId && { runId }) };
    await jobs.enqueue({ type: TAKE_JOB, ownerId, projectId, payload }, tx);
    return take!;
  });

/** What the version of a shot in this file was made from. */
export const madeFor = async (db: Db | Tx, assetId: string): Promise<Made | undefined> => {
  const [take] = await db.select().from(filmTakes).where(eq(filmTakes.assetId, assetId));
  return take?.made;
};

/** How far the shots are that are being filmed, by their file. */
export async function filming({ jobs }: Pick<Services, "jobs">, { ownerId, projectId }: Place) {
  const working = (await jobs.list(ownerId, projectId, TAKE_JOB)).filter(({ status }) =>
    ["queued", "running"].includes(status),
  );
  return new Map(working.map((job) => [job.payload.assetId as string, job]));
}

/** Ends the filming that one answer began, because the person stopped that answer. */
export async function stopFilming(needs: Pick<Services, "jobs">, place: Place, runId: string) {
  const working = [...(await filming(needs, place)).values()];
  const mine = working.filter(({ payload }) => payload.runId === runId);
  const ends = await Promise.allSettled(mine.map(({ id }) => needs.jobs.cancel(id, place.ownerId)));
  // One can have ended by itself at this moment.
  for (const end of ends)
    if (end.status === "rejected" && end.reason?.code !== "finished") throw end.reason;
}
