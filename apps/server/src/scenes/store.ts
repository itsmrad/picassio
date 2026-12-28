import type { FilmInput } from "@picassio/scenes";
import { and, desc, eq } from "drizzle-orm";

import { may, requireRight } from "../access/project.ts";
import type { Database } from "../db/client.ts";
import { scenes } from "../db/schema.ts";

export type Scene = typeof scenes.$inferSelect;
type Kept = Scene["kept"];

/** How many people and places a project remembers besides those of its films. */
const MOST_KEPT = 40;

/** The scenes of projects, and the people and places in them. */
export class Scenes {
  private readonly database: Database;
  /**
   * What each shot looked like when the assistant last saw it, by project and scene, and what was
   * wrong with its light. After a restart it looks again.
   */
  readonly seen = new Map<string, Map<string, { look: string; dark?: string }>>();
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

  /** Saves the film. Whoever is not in it any more is kept, so that they can come back. */
  async save(ownerId: string, projectId: string, name: string, film: FilmInput): Promise<Scene> {
    return this.db.transaction(async (tx) => {
      await requireRight(tx, ownerId, projectId, "edit");
      const its = and(eq(scenes.projectId, projectId), eq(scenes.name, name));
      const [old] = await tx.select().from(scenes).where(its).for("update");
      const kept: Kept = {
        cast: without({ ...old?.kept.cast, ...old?.film.cast }, film.cast),
        places: without({ ...old?.kept.places, ...old?.film.places }, film.places),
      };
      const [saved] = await tx
        .insert(scenes)
        .values({ projectId, name, film, kept })
        .onConflictDoUpdate({
          target: [scenes.projectId, scenes.name],
          set: { film, kept, updatedAt: new Date() },
        })
        .returning();
      return saved!;
    });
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
