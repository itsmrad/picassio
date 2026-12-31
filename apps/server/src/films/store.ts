import { newId } from "@picassio/core";
import { and, asc, desc, eq } from "drizzle-orm";
import { may, requireRight } from "../access/project.ts";
import type { Db, Tx } from "../db/client.ts";
import { type FilmShot, films, filmTakes } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { hashOf, type Made, SIZES } from "./index-page.ts";

export type Film = typeof films.$inferSelect;
export type Take = typeof filmTakes.$inferSelect;
export const TAKE_JOB = "film.take";
const MOST_FILMS = 20;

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

/**
 * Changes a film as it is at this moment, while nobody else can. Several answers and programs may
 * write, look at, and film the same one.
 */
export const changeFilm = (
  { database }: Needs,
  { ownerId, projectId }: Place,
  name: string,
  change: (film: Film, tx: Tx) => Promise<Partial<Pick<Film, "shape" | "shared" | "shots">>>,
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
    return saved!;
  });

/** Notes something about one shot. All else in the film stays as others have written it meanwhile. */
export const noteShot = (needs: Needs, place: Place, film: string, id: string, note: Note) =>
  changeFilm(needs, place, film, async ({ shots }) => ({
    shots: shots.map((shot) => (shot.id === id ? { ...shot, ...note } : shot)),
  }));
type Note = Partial<Pick<FilmShot, "seen" | "picture" | "draws" | "placed">>;

/** Every version of the shots of a film that was filmed, the oldest first. */
export const takesOf = (db: Db | Tx, film: Film): Promise<Take[]> =>
  db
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
