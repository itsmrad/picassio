import { type Canvas, emptyProject, newId, type ProjectDoc, UNTITLED } from "@picassio/core";
import { and, asc, desc, eq, gt, isNull, or, type SQL, sql } from "drizzle-orm";
import {
  isThere,
  may,
  type Right,
  type Role,
  requireRight,
  roleIn,
  rootOf,
} from "../access/project.ts";
import type { Database, Tx } from "../db/client.ts";
import { projects, series } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import { keptSince } from "../keep.ts";
import type { Projects } from "../projects/service.ts";

/** Also in the bin, so that nobody fills the database with empty ones. */
const MAX_SERIES = 100;
const MAX_EPISODES = 500;
export const MAX_SEASON = 1000;
/** Where numbers wait while others take their place. More than any episode can have. */
const ASIDE = 1_000_000;

type Series = Pick<typeof series.$inferSelect, "id" | "name" | "createdAt" | "updatedAt">;
export interface Episode {
  id: string;
  name: string;
  season: number;
  episodeNo: number;
  durationMs: number;
  coverAssetId: string | null;
  canvas: Canvas;
  updatedAt: Date;
}
/** The project that a series is in, with what the person who asked is there. */
export interface Parent {
  id: string;
  name: string;
  role: Role;
}

const canvasOf = sql<Canvas>`${projects.doc}->'canvas'`;
const shownSeries = {
  ...{ id: series.id, name: series.name },
  ...{ createdAt: series.createdAt, updatedAt: series.updatedAt },
};

/**
 * The series of a project and the order of their episodes. An episode is a project, so everything
 * else about one, such as its name and the bin, is in `Projects`.
 */
export class SeriesStore {
  private readonly database: Database;
  private readonly projects: Projects;

  constructor(database: Database, projects: Projects) {
    this.database = database;
    this.projects = projects;
  }

  private get db() {
    return this.database.db;
  }

  async list(projectId: string, userId: string) {
    const [project] = await this.db
      .select({
        ...{ id: projects.id, name: projects.name, role: roleIn(userId, projectId) },
        /** Its own id, or for an episode the project that has the series. */
        rootId: rootOf(projectId),
      })
      .from(projects)
      .where(and(eq(projects.id, projectId), may(userId, "read", projectId), isThere(projects.id)));
    if (!project) throw notFound("Project");
    return {
      project: project as Parent & { rootId: string },
      series: await this.read(eq(series.projectId, projectId)),
    };
  }

  async get(seriesId: string, userId: string) {
    const project = await this.parentOf(seriesId, userId);
    const [found] = await this.read(eq(series.id, seriesId));
    if (!found) throw notFound("Series");
    return { ...found, project };
  }

  /** Without what is in the bin. */
  private async read(which: SQL): Promise<(Series & { episodes: Episode[] })[]> {
    const theirs = and(which, isNull(series.deletedAt));
    const { id, name, season, episodeNo, durationMs, coverAssetId, updatedAt } = projects;
    const [all, episodes] = await Promise.all([
      this.db
        .select(shownSeries)
        .from(series)
        .where(theirs)
        .orderBy(asc(series.createdAt), asc(series.id)),
      this.db
        .select({
          ...{ id, name, season, episodeNo, durationMs, coverAssetId, updatedAt },
          ...{ canvas: canvasOf, seriesId: series.id },
        })
        .from(projects)
        .innerJoin(series, eq(series.id, projects.seriesId))
        .where(and(theirs, isNull(projects.deletedAt)))
        .orderBy(asc(season), asc(episodeNo)),
    ]);
    return all.map((one) => ({
      ...one,
      episodes: episodes
        .filter(({ seriesId }) => seriesId === one.id)
        .map(({ seriesId, ...episode }) => episode as Episode),
    }));
  }

  /** The project of a series that is not in the bin, or a 404 that says nothing about it. */
  private async parentOf(seriesId: string, userId: string, right: Right = "read"): Promise<Parent> {
    const [found] = await this.db
      .select({ ...{ id: projects.id, name: projects.name }, role: roleIn(userId, projects.id) })
      .from(series)
      .innerJoin(projects, eq(projects.id, series.projectId))
      .where(
        and(
          ...[eq(series.id, seriesId), isNull(series.deletedAt), isNull(projects.deletedAt)],
          may(userId, "read", projects.id),
        ),
      );
    if (!found) throw notFound("Series");
    await requireRight(this.db, userId, found.id, right);
    return found as Parent;
  }

  /**
   * One change at a time to the series of a project. Its row comes first and the member's after it,
   * as in every edit. Whoever accepts an invitation waits too, so that they miss no new episode.
   */
  private change<T>(
    projectId: string,
    userId: string,
    work: (tx: Tx, parent: { ownerId: string; canvas: Canvas }) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const its = eq(projects.id, projectId);
      await tx.select({ id: projects.id }).from(projects).where(its).for("no key update");
      await requireRight(tx, userId, projectId, "edit");
      const [parent] = await tx
        .select({ ownerId: projects.ownerId, seriesId: projects.seriesId, canvas: canvasOf })
        .from(projects)
        .where(and(its, isThere(projects.id)));
      if (!parent) throw notFound("Project");
      if (parent.seriesId) {
        const text = "This is an episode. Make the series in the project that it belongs to.";
        throw new AppError(409, "is_episode", text);
      }
      return work(tx, parent);
    });
  }

  /** The same for a series that may have gone to the bin just now. */
  private async changeIn<T>(
    seriesId: string,
    userId: string,
    work: (tx: Tx, parent: { ownerId: string; canvas: Canvas }) => Promise<T>,
  ): Promise<T> {
    const { id } = await this.parentOf(seriesId, userId, "edit");
    return this.change(id, userId, async (tx, parent) => {
      const there = and(eq(series.id, seriesId), isNull(series.deletedAt));
      if (!(await tx.$count(series, there))) throw notFound("Series");
      return work(tx, parent);
    });
  }

  async create(projectId: string, userId: string, name: string) {
    await requireRight(this.db, userId, projectId, "edit");
    return this.change(projectId, userId, async (tx) => {
      if ((await tx.$count(series, eq(series.projectId, projectId))) >= MAX_SERIES) {
        const text = `A project can have ${MAX_SERIES} series, also counting the bin.`;
        throw new AppError(422, "too_many", text);
      }
      const row = { id: newId("srs"), projectId, name };
      const [made] = await tx.insert(series).values(row).returning(shownSeries);
      return { ...made!, episodes: [] as Episode[] };
    });
  }

  async rename(seriesId: string, userId: string, name: string) {
    await this.changeIn(seriesId, userId, (tx) =>
      tx.update(series).set({ name }).where(eq(series.id, seriesId)),
    );
  }

  /** An empty project at the end of a season, or of the last one. It has the shape of the newest. */
  async addEpisode(
    seriesId: string,
    userId: string,
    { name = UNTITLED, season }: { name?: string; season?: number },
  ): Promise<Episode> {
    return this.changeIn(seriesId, userId, async (tx, parent) => {
      const its = eq(projects.seriesId, seriesId);
      if ((await tx.$count(projects, its)) >= MAX_EPISODES) {
        const text = `A series can have ${MAX_EPISODES} episodes, also counting the bin.`;
        throw new AppError(422, "too_many", text);
      }
      const { episodeNo } = projects;
      const there = and(its, isNull(projects.deletedAt));
      const [last] = await tx
        .select({ season: projects.season })
        .from(projects)
        .where(there)
        .orderBy(desc(projects.season))
        .limit(1);
      const [newest] = await tx
        .select({ canvas: canvasOf })
        .from(projects)
        .where(there)
        .orderBy(desc(projects.createdAt))
        .limit(1);
      const into = season ?? last?.season ?? 1;
      const [end] = await tx
        .select({ no: sql<number>`coalesce(max(${episodeNo}), 0)`.mapWith(Number) })
        .from(projects)
        .where(and(its, eq(projects.season, into)));
      const doc: ProjectDoc = emptyProject(newest?.canvas ?? parent.canvas);
      const [made] = await tx
        .insert(projects)
        .values({
          ...{ id: newId("prj"), ownerId: parent.ownerId, name, doc },
          ...{ seriesId, season: into, episodeNo: end!.no + 1 },
        })
        .returning();
      const { id, durationMs, coverAssetId, updatedAt } = made!;
      return {
        ...{ id, name, season: into, episodeNo: made!.episodeNo!, durationMs, coverAssetId },
        ...{ canvas: doc.canvas, updatedAt },
      };
    });
  }

  /**
   * Puts an episode before another one, or at the end of a season. Naming the neighbour, and not a
   * place in a list, lets two people do this at once: both moves count.
   */
  async move(
    seriesId: string,
    userId: string,
    episodeId: string,
    { season, before }: { season: number; before: string | null },
  ) {
    await this.changeIn(seriesId, userId, async (tx) => {
      const { id, episodeNo, deletedAt } = projects;
      const all = await tx
        .select({ id, season: projects.season, episodeNo, deletedAt })
        .from(projects)
        .where(eq(projects.seriesId, seriesId))
        .orderBy(asc(episodeNo));
      const there = all.filter((one) => !one.deletedAt);
      const moved = there.find((one) => one.id === episodeId);
      if (!moved) throw notFound("Episode");
      if (before === episodeId) return;
      const inSeason = (n: number) => there.filter((one) => one.season === n && one !== moved);
      const order = inSeason(season);
      const at = before ? order.findIndex((one) => one.id === before) : order.length;
      if (at < 0) {
        const text = "The episodes changed in the meantime. Look at the list, then move it again.";
        throw new AppError(409, "changed_meanwhile", text);
      }
      order.splice(at, 0, moved);
      const from = moved.season!;
      const seasons = new Map([
        [from, inSeason(from)],
        [season, order],
      ]);
      const changed = [...seasons].flatMap(([season, episodes]) => {
        // An episode in the bin keeps its number, and has it when it comes back.
        const taken = all.filter((one) => one.deletedAt && one.season === season);
        let no = 0;
        return episodes.flatMap((one) => {
          do no++;
          while (taken.some((gone) => gone.episodeNo === no));
          const same = one.season === season && one.episodeNo === no;
          return same ? [] : [{ id: one.id, season, no }];
        });
      });
      await this.renumber(tx, changed);
    });
  }

  /** In two steps, because no two episodes may have one number even for a moment. */
  private async renumber(tx: Tx, changed: { id: string; season: number; no: number }[]) {
    if (!changed.length) return;
    const rows = sql`jsonb_to_recordset(${JSON.stringify(changed)}::jsonb)
      as placed(id text, season int, no int)`;
    await tx.execute(sql`update ${projects} p set episode_no = p.episode_no + ${ASIDE}::int
      from ${rows} where p.id = placed.id`);
    await tx.execute(sql`update ${projects} p set season = placed.season, episode_no = placed.no
      from ${rows} where p.id = placed.id`);
  }

  /** Moves to the bin, and its episodes with it. `restore` brings them back for 7 days. */
  async remove(seriesId: string, userId: string) {
    const { id } = await this.parentOf(seriesId, userId, "own");
    const its = and(eq(series.id, seriesId), isNull(series.deletedAt));
    await this.db.update(series).set({ deletedAt: new Date() }).where(its);
    await this.projects.tellMembers(id);
  }

  /** Not those of a project that is in the bin itself. They come back with that. */
  listRemoved(ownerId: string) {
    return this.db
      .select({
        ...{ id: series.id, name: series.name, deletedAt: series.deletedAt },
        projectName: projects.name,
      })
      .from(series)
      .innerJoin(projects, eq(projects.id, series.projectId))
      .where(
        and(
          ...[eq(projects.ownerId, ownerId), isNull(projects.deletedAt)],
          gt(series.deletedAt, keptSince()),
        ),
      )
      .orderBy(desc(series.deletedAt));
  }

  async restore(seriesId: string, ownerId: string) {
    const kept = or(isNull(series.deletedAt), gt(series.deletedAt, keptSince()));
    const [found] = await this.db
      .select({ projectId: projects.id, deletedAt: projects.deletedAt })
      .from(series)
      .innerJoin(projects, eq(projects.id, series.projectId))
      .where(and(eq(series.id, seriesId), kept, may(ownerId, "own", projects.id)));
    if (!found) throw notFound("Series");
    if (found.deletedAt) {
      const text = "The project of this series is in the bin. Restore the project first.";
      throw new AppError(409, "project_removed", text);
    }
    const [back] = await this.db
      .update(series)
      .set({ deletedAt: null })
      .where(and(eq(series.id, seriesId), kept))
      .returning({ id: series.id });
    if (!back) throw notFound("Series");
    await this.projects.tellMembers(found.projectId);
  }
}
