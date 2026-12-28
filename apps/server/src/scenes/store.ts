import type { FilmInput } from "@picassio/scenes";
import { and, desc, eq, notInArray, sql } from "drizzle-orm";

import { may, requireRight } from "../access/project.ts";
import type { Database } from "../db/client.ts";
import { sceneStills, scenes } from "../db/schema.ts";
import { PACE_TOLD, type SeenShots } from "./seen.ts";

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
      const ids = [PACE_TOLD, ...film.shots.map((shot) => shot.id)];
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
      await tx
        .delete(sceneStills)
        .where(
          and(
            ...[eq(sceneStills.projectId, projectId), eq(sceneStills.scene, name)],
            isNew ? undefined : notInArray(sceneStills.shot, ids),
          ),
        );
      return saved!;
    });
  }

  /**
   * Keeps the newest picture of a shot, for people who wait, and answers with its address below
   * `/projects/:id/stills/`. For somebody who may only look, nothing is kept.
   */
  async keepStill(ownerId: string, projectId: string, name: string, shot: string, jpeg: string) {
    const at = new Date();
    const mine = may(ownerId, "edit", scenes.projectId);
    const rows = await this.db
      .insert(sceneStills)
      .select(
        // In the order of the columns.
        sql`select ${scenes.projectId}, ${scenes.name}, ${shot}::text, ${jpeg}::text,
              ${at.toISOString()}::timestamptz
            from ${scenes}
            where ${scenes.projectId} = ${projectId} and ${scenes.name} = ${name} and ${mine}`,
      )
      .onConflictDoUpdate({
        target: [sceneStills.projectId, sceneStills.scene, sceneStills.shot],
        set: { picture: jpeg, updatedAt: at },
      })
      .returning({ shot: sceneStills.shot });
    return rows.length ? addressOf(name, shot, at) : undefined;
  }

  /** Where the pictures of a scene are, by shot. */
  async stills(projectId: string, name: string): Promise<Map<string, string>> {
    const { shot, updatedAt } = sceneStills;
    const rows = await this.db
      .select({ shot, updatedAt })
      .from(sceneStills)
      .where(and(eq(sceneStills.projectId, projectId), eq(sceneStills.scene, name)));
    return new Map(rows.map((row) => [row.shot, addressOf(name, row.shot, row.updatedAt)]));
  }

  async still(userId: string, projectId: string, name: string, shot: string) {
    const [row] = await this.db
      .select({ picture: sceneStills.picture })
      .from(sceneStills)
      .where(
        and(
          ...[eq(sceneStills.projectId, projectId), eq(sceneStills.scene, name)],
          ...[eq(sceneStills.shot, shot), may(userId, "read", sceneStills.projectId)],
        ),
      );
    return row?.picture;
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

/** The time at its end makes browsers ask again for a picture that is new. */
const addressOf = (scene: string, shot: string, at: Date) =>
  `${scene}/${encodeURIComponent(shot)}?at=${at.getTime()}`;

function without<T>(all: Record<string, T>, here: Record<string, T>): Record<string, T> {
  const gone = Object.entries(all).filter(([name]) => !Object.hasOwn(here, name));
  return Object.fromEntries(gone.slice(-MOST_KEPT));
}
