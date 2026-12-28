import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { may, requireRight } from "../access/project.ts";
import type { Database } from "../db/client.ts";
import { webFilms } from "../db/schema.ts";

export interface WebShot {
  id: string;
  /** What is said while it is seen. */
  line?: string;
  /** The file that says it. */
  voice?: string;
  /** How long it is when nobody speaks. */
  seconds?: number;
  code: string;
}
export type FilmedShots = Record<string, { hash: string; assetId: string }>;
export type WebFilm = typeof webFilms.$inferSelect;
type Content = Pick<WebFilm, "shape" | "shots">;

/** Changes when the shot would look different. */
export const hashOf = (shot: WebShot, shape: WebFilm["shape"]) =>
  createHash("sha256")
    .update(JSON.stringify([shape, shot.code, shot.voice, shot.line, shot.seconds]))
    .digest("hex")
    .slice(0, 24);

/** The films of projects whose shots are web pages. */
export class WebFilms {
  private readonly database: Database;
  constructor(database: Database) {
    this.database = database;
  }

  /** The newest first. */
  list(ownerId: string, projectId: string): Promise<WebFilm[]> {
    return this.database.db
      .select()
      .from(webFilms)
      .where(and(eq(webFilms.projectId, projectId), may(ownerId, "read", webFilms.projectId)))
      .orderBy(desc(webFilms.updatedAt), webFilms.name);
  }

  async save(ownerId: string, projectId: string, name: string, content: Content): Promise<WebFilm> {
    return this.database.db.transaction(async (tx) => {
      await requireRight(tx, ownerId, projectId, "edit");
      const [saved] = await tx
        .insert(webFilms)
        .values({ projectId, name, ...content })
        .onConflictDoUpdate({
          target: [webFilms.projectId, webFilms.name],
          set: { ...content, updatedAt: new Date() },
        })
        .returning();
      return saved!;
    });
  }

  async keep(
    ownerId: string,
    { projectId, name }: Pick<WebFilm, "projectId" | "name">,
    what: Partial<Pick<WebFilm, "seen" | "filmed" | "placed">>,
  ) {
    const mine = may(ownerId, "edit", webFilms.projectId);
    await this.database.db
      .update(webFilms)
      .set(what)
      .where(and(eq(webFilms.projectId, projectId), eq(webFilms.name, name), mine));
  }
}
