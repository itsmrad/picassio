import type { FilmInput } from "@picassio/scenes";
import { and, desc, eq, sql } from "drizzle-orm";

import { may, requireRight } from "../access/project.ts";
import type { Database } from "../db/client.ts";
import { scenes } from "../db/schema.ts";
import { FILM_REPAIRED, PACE_TOLD, type SeenShots } from "./seen.ts";

export type Scene = typeof scenes.$inferSelect;
type Kept = Scene["kept"];

/** How many people and places a project remembers besides those of its films. */
const MOST_KEPT = 40;

/** The scenes of projects, and the people and places in them. */
export class Scenes {
  private readonly database: Database;
  constructor(database: Database) {
    this.database = database;
  }
  private get db() {
    return this.database.db;
  }

  /** The newest first. */
  list(ownerId: string, projectId: string): Promise<Scene[]> {
    return this.db
      .select()
      .from(scenes)
      .where(and(eq(scenes.projectId, projectId), may(ownerId, "read", scenes.projectId)))
      .orderBy(desc(scenes.updatedAt), scenes.name);
  }

  async get(ownerId: string, projectId: string, name: string): Promise<Scene | undefined> {
    return (await this.list(ownerId, projectId)).find((scene) => scene.name === name);
  }

  /**
   * Saves the film. Whoever is not in it any more is kept, so that they can come back. With `isNew`,
   * nothing that was seen of the last story counts for this one.
   */
  async save(
    ownerId: string,
    projectId: string,
    name: string,
    film: FilmInput,
    isNew = false,
  ): Promise<Scene> {
    return this.db.transaction(async (tx) => {
      await requireRight(tx, ownerId, projectId, "edit");
      const its = and(eq(scenes.projectId, projectId), eq(scenes.name, name));
      const [old] = await tx.select().from(scenes).where(its).for("update");
      const kept: Kept = {
        cast: without({ ...old?.kept.cast, ...old?.film.cast }, film.cast),
        places: without({ ...old?.kept.places, ...old?.film.places }, film.places),
      };
      const ids = [PACE_TOLD, FILM_REPAIRED, ...film.shots.map((shot) => shot.id)];
      const before = Object.entries((!isNew && old?.seen) || {});
      const seen = Object.fromEntries(before.filter(([id]) => ids.includes(id)));
      const [saved] = await tx
        .insert(scenes)
        .values({ projectId, name, film, kept, seen })
        .onConflictDoUpdate({
          target: [scenes.projectId, scenes.name],
          set: { film, kept, seen, updatedAt: new Date() },
        })
        .returning();
      return saved!;
    });
  }

  /** Keeps what was seen of these shots. For somebody who may only look, nothing is kept. */
  async keepSeen(ownerId: string, projectId: string, name: string, some: SeenShots) {
    const mine = may(ownerId, "edit", scenes.projectId);
    await this.db
      .update(scenes)
      .set({ seen: sql`${scenes.seen} || ${JSON.stringify(some)}::jsonb` })
      .where(and(eq(scenes.projectId, projectId), eq(scenes.name, name), mine));
  }

  async filmed(projectId: string, name: string, assetId: string, placed: string[]) {
    await this.db
      .update(scenes)
      .set({ assetId, placed })
      .where(and(eq(scenes.projectId, projectId), eq(scenes.name, name)));
  }

  /** Everybody and every place that the project knows. The newest wins where two share a name. */
  async known(ownerId: string, projectId: string): Promise<Kept> {
    const all = await this.list(ownerId, projectId);
    const oldestFirst = [...all].reverse();
    return {
      cast: Object.assign(
        {},
        ...oldestFirst.map((s) => s.kept.cast),
        ...oldestFirst.map((s) => s.film.cast),
      ),
      places: Object.assign(
        {},
        ...oldestFirst.map((s) => s.kept.places),
        ...oldestFirst.map((s) => s.film.places),
      ),
    };
  }
}

function without<T>(all: Record<string, T>, here: Record<string, T>): Record<string, T> {
  const gone = Object.entries(all).filter(([name]) => !Object.hasOwn(here, name));
  return Object.fromEntries(gone.slice(-MOST_KEPT));
}
