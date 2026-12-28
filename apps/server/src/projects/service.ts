import {
  type AssetRef,
  applyEffects,
  applyOps,
  Canvas,
  diffDocs,
  type Effect,
  emptyProject,
  newId,
  type Op,
  OpError,
  ProjectDoc,
  projectDurationMs,
  revertEffects,
} from "@picassio/core";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { prettifyError } from "zod";
import { currentKeyId } from "../access/current.ts";
import {
  goneAt,
  isThere,
  keepForOwner,
  may,
  type Right,
  type Role,
  refuseUnless,
  requireRight,
  roleIn,
  rootOf,
  shareAdded,
} from "../access/project.ts";
import type { Database, Db, Tx } from "../db/client.ts";
import { PAGE } from "../db/page.ts";
import {
  assets,
  jobs,
  projectMembers,
  projects,
  type RevisionAuthor,
  revisions,
  series,
  shares,
  user,
  versions,
} from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import { keptSince } from "../keep.ts";
import { storable } from "../text.ts";
import { type Known, Recent } from "./recent.ts";

/** With what the person who asked for it is in it. */
export type Project = typeof projects.$inferSelect & { role: Role };

export interface CommitInput {
  projectId: string;
  /** Who makes the edit. As everywhere here, that is not always the owner of the project. */
  ownerId: string;
  ops: Op[];
  /** Short description for the history list, such as "Trim clip". */
  label: string;
  author: RevisionAuthor;
  groupId?: string;
  clientId?: string;
  /** The same for every attempt to save one edit. A repeated attempt changes nothing. */
  commitId?: string;
  /**
   * Revision the author was looking at. When given, the commit is refused if anyone outside its
   * group has since changed the same fields, or moved, added, or removed a clip, so that an agent
   * never edits what it has not seen.
   */
  baseRevision?: number;
  /** Commit only while the project is still at this revision, for work planned from all of it. */
  onlyAtRevision?: number;
  /** Something else to save: either both are saved or neither. Skipped for a repeated attempt. */
  together?: (tx: Tx) => Promise<unknown>;
}

export interface CommitResult {
  revision: number;
  doc: ProjectDoc;
  /** What this one revision changed. Empty when nothing was saved. */
  effects: Effect[];
  /** Undo and redo: fields left alone because they were changed later. */
  kept?: number;
}

type Written = CommitResult & Pick<Known, "updatedAt">;

/** Automatic checkpoints kept per project. Named versions are never removed. */
const MAX_AUTO_VERSIONS = 50;
/** Projects taken out of the bin for good at a time. */
const PURGED_AT_ONCE = 50;
/** Most edits that one undo passes over because later ones are in the way. */
const MAX_SKIPPED = 100;
/** An edit by hand that takes out so many parts is saved with a version from before it. */
const MANY_CUTS = 50;

export class Projects {
  private readonly database: Database;
  private readonly events: Events;
  private readonly recent = new Recent();

  constructor(database: Database, events: Events) {
    this.database = database;
    this.events = events;
  }

  private get db() {
    return this.database.db;
  }

  /** Without episodes, which are listed in their series. With `only`, that one project, whatever it is. */
  async list(ownerId: string, only?: string) {
    const { projectId, userId } = projectMembers;
    const shared = this.db
      .select({ id: projectId })
      .from(projectMembers)
      .where(eq(userId, ownerId));
    return this.db
      .select({
        id: projects.id,
        name: projects.name,
        durationMs: projects.durationMs,
        coverAssetId: projects.coverAssetId,
        // The rest of a project can be large, and a list does not show it.
        canvas: sql<Canvas>`${projects.doc}->'canvas'`,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        role: sql<Role>`${roleIn(ownerId, projects.id)}`,
      })
      .from(projects)
      .where(
        and(
          only
            ? and(eq(projects.id, only), may(ownerId, "read", projects.id), isThere(projects.id))
            : and(
                or(eq(projects.ownerId, ownerId), inArray(projects.id, shared)),
                isNull(projects.seriesId),
                isNull(projects.deletedAt),
              ),
        ),
      )
      .orderBy(desc(projects.updatedAt));
  }

  async create(
    ownerId: string,
    name: string,
    canvas: Partial<Canvas> = {},
    id?: string,
  ): Promise<Project> {
    const chosen = canvas.width || canvas.height;
    const doc = emptyProject(chosen ? canvas : { auto: true, ...canvas });
    Canvas.parse(doc.canvas);
    return this.insert(ownerId, name, doc, id);
  }

  /**
   * Makes a project from a document that came from outside. Every part is added as an operation, so
   * it is checked like an edit. `whenValid` runs before it is saved, and not for a refused one.
   */
  async createFrom(
    ownerId: string,
    name: string,
    doc: ProjectDoc,
    whenValid: () => Promise<void>,
  ): Promise<Project> {
    const checked = explain(() =>
      applyOps({ ...doc, tracks: [], markers: [] }, [
        ...doc.tracks.map((track) => ({ type: "track.add" as const, track })),
        { type: "markers.set", markers: doc.markers },
      ]),
    );
    // Every later read checks this too, so a project that fails could never be opened again.
    const result = ProjectDoc.safeParse(checked);
    if (!result.success) throw new AppError(400, "invalid", prettifyError(result.error));
    await whenValid();
    return this.insert(ownerId, name, result.data);
  }

  private async insert(ownerId: string, name: string, doc: ProjectDoc, id = newId("prj")) {
    const [row] = await this.db
      .insert(projects)
      .values({
        id,
        ownerId,
        name,
        doc,
        durationMs: projectDurationMs(doc),
        coverAssetId: coverOf(doc),
      })
      .returning();
    return { ...row!, role: "owner" as const };
  }

  /** The project, or a 404 that does not reveal whether someone else has it. */
  async get(projectId: string, ownerId: string, right: Right = "read"): Promise<Project> {
    const known = this.recent.get(projectId);
    const [row] = await this.query(this.db, projectId, ownerId, known);
    const project = await this.complete(this.db, row, known);
    refuseUnless(right, project.role);
    return project;
  }

  /** Whether a project this person can open has the file described like this. */
  async uses(ownerId: string, file: AssetRef): Promise<boolean> {
    const described = sql`${projects.doc}->'assets'->${file.id}::text = ${JSON.stringify(file)}::jsonb`;
    // The file first: asking for the rights in every project there is takes long.
    const having = sql`(with having as materialized (
      select ${projects.id} from ${projects} where ${described}) select id from having)`;
    const [found] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(inArray(projects.id, having), may(ownerId, "read", projects.id), isThere(projects.id)),
      )
      .limit(1);
    return !!found;
  }

  /** Leaves the content out when it is still what we know, because it can be large. */
  private query(db: Db | Tx, projectId: string, ownerId: string, known?: Known) {
    const same =
      known && and(eq(projects.revision, known.revision), eq(projects.updatedAt, known.updatedAt));
    return db
      .select({
        ...getTableColumns(projects),
        doc: sql<ProjectDoc | null>`case when ${same ?? sql`false`} then null else ${projects.doc} end`,
        role: sql<Role>`${roleIn(ownerId, projectId)}`,
      })
      .from(projects)
      .where(and(eq(projects.id, projectId), may(ownerId, "read", projectId), isThere(projectId)));
  }

  private async complete(
    db: Db | Tx,
    row: Awaited<ReturnType<Projects["query"]>>[number] | undefined,
    known?: Known,
  ): Promise<Project> {
    if (!row) throw notFound("Project");
    // Fields added to the project format since this one was saved get their defaults.
    const doc = row.doc ? await this.newest(db, row, ProjectDoc.parse(row.doc)) : known!.doc;
    const project = { ...row, doc, docRevision: null };
    this.recent.keep(row.id, project);
    return project;
  }

  /** Completes a saved document with the revisions it lacks. */
  private async newest(
    db: Db | Tx,
    { id, revision, docRevision }: Pick<Project, "id" | "revision" | "docRevision">,
    doc: ProjectDoc,
  ) {
    if (docRevision === null) return doc;
    const missing = await db
      .select({ effects: revisions.effects })
      .from(revisions)
      .where(
        and(
          eq(revisions.projectId, id),
          gt(revisions.revision, docRevision),
          lte(revisions.revision, revision),
        ),
      )
      .orderBy(asc(revisions.revision));
    if (missing.length !== revision - docRevision) {
      throw new Error(`Project ${id} lacks some of its revisions.`);
    }
    const effects = missing.flatMap((r) => r.effects);
    return ProjectDoc.parse(applyEffects(doc, effects));
  }

  /**
   * When its owner does it, the public pages of its videos follow, except those with a title of
   * their own.
   * With `only`, nothing changes when it has another name by now. With `keepPages`, the public
   * pages keep their titles, as they do for an editor. The answer is whether there are any such.
   */
  async rename(
    projectId: string,
    ownerId: string,
    name: string,
    { only, keepPages = false }: { only?: string; keepPages?: boolean } = {},
  ) {
    await this.get(projectId, ownerId, "edit");
    return this.db.transaction(async (tx) => {
      const role = await requireRight(tx, ownerId, projectId, "edit");
      const mine = eq(projects.id, projectId);
      const [before] = await tx
        .select({ name: projects.name })
        .from(projects)
        .where(mine)
        .for("update");
      if (!before) throw notFound("Project");
      if (only !== undefined && before.name !== only) return false;
      await tx.update(projects).set({ name }).where(mine);
      const videos = tx
        .select({ id: assets.id })
        .from(assets)
        .where(eq(assets.projectId, projectId));
      const pages = inArray(shares.assetId, videos);
      // A public page changes only when the owner does it.
      const keep = keepPages || role !== "owner";
      const kept = keep
        ? await tx.select({ id: shares.id }).from(shares).where(pages).limit(1)
        : [];
      if (!keep) {
        await tx
          .update(shares)
          .set({ title: name })
          .where(and(pages, eq(shares.title, before.name)));
      }
      const event = { ownerId, projectId, type: "project.renamed", data: { name } };
      await this.events.publish(event, tx);
      return kept.length > 0;
    });
  }

  async duplicate(projectId: string, ownerId: string) {
    const source = await this.get(projectId, ownerId);
    // A name has at most 200 letters. Half an emoji at the cut goes too.
    const name = source.name.slice(0, 195).replace(/\p{Surrogate}$/u, "");
    return this.insert(ownerId, `${name} copy`, source.doc);
  }

  /** Moves to the bin. `restore` brings it back for 7 days. */
  async remove(projectId: string, ownerId: string) {
    await this.get(projectId, ownerId, "own");
    await this.db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, projectId));
    await this.tellMembers(projectId);
  }

  /** Not the episodes of a series or project that is in the bin itself. They come back with that. */
  async listRemoved(ownerId: string) {
    const { season, episodeNo } = projects;
    return this.db
      .select({
        ...{ id: projects.id, name: projects.name, deletedAt: projects.deletedAt },
        ...{ seriesName: series.name, season, episodeNo },
      })
      .from(projects)
      .leftJoin(series, eq(series.id, projects.seriesId))
      .where(
        and(
          eq(projects.ownerId, ownerId),
          gt(projects.deletedAt, keptSince()),
          or(isNull(projects.seriesId), and(isNull(series.deletedAt), isThere(series.projectId))),
        ),
      )
      .orderBy(desc(projects.deletedAt));
  }

  async restore(projectId: string, ownerId: string) {
    const [within] = await this.db
      .select({
        isThere: sql<boolean>`${series.deletedAt} is null and ${isThere(series.projectId)}`,
      })
      .from(projects)
      .innerJoin(series, eq(series.id, projects.seriesId))
      .where(and(eq(projects.id, projectId), eq(projects.ownerId, ownerId)));
    if (within && !within.isThere) {
      const text = "This episode's series is in the bin. Restore the series or its project first.";
      throw new AppError(409, "series_removed", text);
    }
    const [row] = await this.db
      .update(projects)
      .set({ deletedAt: null })
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.ownerId, ownerId),
          or(isNull(projects.deletedAt), gt(projects.deletedAt, keptSince())),
        ),
      )
      .returning({ id: projects.id });
    if (!row) throw notFound("Project");
    await this.tellMembers(projectId);
  }

  /** Has everyone who was invited look again at what they may do. */
  async tellMembers(projectId: string) {
    const members = await this.db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, rootOf(projectId)));
    for (const { userId } of members) await this.events.accessChanged(userId, projectId);
  }

  /**
   * Deletes projects for good that nobody can restore any more, with their history and chats. Files
   * stay in the library of whoever added them. Episodes go before their series, and those before their
   * project, which waits for the last of them. One project at a time, and one that fails does not
   * count, so that it holds up no other. For the same reason a project with many episodes takes turns
   * with the rest.
   * shortcut: 50 each hour, until people delete more than that.
   */
  async purge() {
    // An hour longer than people can restore a project, so that the two never meet.
    const since = new Date(keptSince().getTime() - 3600_000);
    // What an export saved for itself is found only through its job.
    const busy = this.db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.projectId, projects.id),
          or(
            inArray(jobs.status, ["queued", "running"]),
            sql`jsonb_exists(${jobs.payload}, 'snapshot')`,
          ),
        ),
      );
    const left = alias(projects, "episode");
    const episodes = this.db
      .select({ id: left.id })
      .from(left)
      .innerJoin(series, eq(series.id, left.seriesId))
      .where(eq(series.projectId, projects.id));
    const over = and(
      // The quick question first: most projects are neither.
      or(isNotNull(projects.deletedAt), isNotNull(projects.seriesId)),
      lt(goneAt(projects.id), since),
      notExists(busy),
    );
    const old = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(over)
      .orderBy(
        sql`row_number() over (partition by ${rootOf(projects.id)}
          order by ${isNull(projects.seriesId)}, ${goneAt(projects.id)})`,
        goneAt(projects.id),
      );
    const problems: unknown[] = [];
    let count = 0;
    for (const { id } of old) {
      if (count === PURGED_AT_ONCE) break;
      try {
        count += await this.db.transaction(async (tx) => {
          await keepForOwner(tx, id);
          // Checked again, in case it was restored just now.
          const gone = await tx
            .delete(projects)
            .where(and(eq(projects.id, id), over, notExists(episodes)))
            .returning({ id: projects.id });
          return gone.length;
        });
      } catch (error) {
        problems.push(error);
      }
    }
    const inSeries = this.db.select().from(projects).where(eq(projects.seriesId, series.id));
    await this.db.delete(series).where(and(lt(series.deletedAt, since), notExists(inSeries)));
    if (problems.length) throw new AggregateError(problems, "Some projects could not go yet.");
    return count;
  }

  /** Locks the project, so that revisions are written one at a time, and saves a new one. */
  private async change(
    projectId: string,
    ownerId: string,
    edit: (tx: Tx, project: Project) => Promise<Written>,
  ): Promise<CommitResult> {
    const { updatedAt, ...result } = await this.db.transaction(async (tx) => {
      const known = this.recent.get(projectId);
      const [row] = await this.query(tx, projectId, ownerId, known).for("update");
      const project = await this.complete(tx, row, known);
      if (project.role !== "owner") await requireRight(tx, ownerId, projectId, "edit");
      const written = await edit(tx, project);
      const added = Object.keys(written.doc.assets).filter((id) => !project.doc.assets[id]);
      if (added.length) await shareAdded(tx, project, ownerId, added);
      return written;
    });
    this.recent.keep(projectId, { ...result, updatedAt });
    return result;
  }

  private async write(
    tx: Tx,
    project: Project,
    doc: ProjectDoc,
    row: Omit<typeof revisions.$inferInsert, "projectId" | "revision"> & { userId: string },
  ): Promise<Written> {
    const revision = project.revision + 1;
    await tx.insert(revisions).values({ ...row, projectId: project.id, revision });
    const updatedAt = new Date();
    await tx
      .update(projects)
      .set({
        doc,
        docRevision: null,
        revision,
        durationMs: projectDurationMs(doc),
        coverAssetId: coverOf(doc),
        updatedAt,
      })
      .where(eq(projects.id, project.id));
    await this.events.publish(
      {
        ownerId: project.ownerId,
        projectId: project.id,
        type: "project.revision",
        data: {
          revision,
          kind: row.kind,
          author: row.author,
          label: row.label,
          clientId: row.clientId ?? null,
        },
      },
      tx,
    );
    return { revision, doc, effects: row.effects, updatedAt };
  }

  /**
   * Applies operations to the newest revision. Operations name things by id, so an edit made on a
   * slightly older revision still applies; one that no longer makes sense is refused.
   */
  async commit(input: CommitInput): Promise<CommitResult> {
    return this.change(input.projectId, input.ownerId, async (tx, project) => {
      const { ops, label, clientId, commitId } = storable({
        ops: input.ops,
        label: input.label,
        clientId: input.clientId,
        commitId: input.commitId,
      });
      if (commitId && (await this.savedAs(project.id, commitId, tx))) {
        return unchanged(project);
      }
      if (input.onlyAtRevision !== undefined && input.onlyAtRevision !== project.revision) {
        throw new AppError(409, "changed_meanwhile", "The project changed in the meantime.");
      }
      const doc = explain(() => applyOps(project.doc, ops));
      const effects = diffDocs(project.doc, doc);
      const isStale = input.baseRevision !== undefined && input.baseRevision < project.revision;
      if (effects.length === 0) {
        // What it was about is not there any more.
        if (isStale) throw changedMeanwhile();
        await input.together?.(tx);
        return unchanged(project);
      }
      if (isStale) {
        await this.refuseClash(tx, project.id, input, effects);
      }
      await input.together?.(tx);
      const cuts = ops.filter((op) => op.type === "range.delete").length;
      if (input.author === "user" && cuts >= MANY_CUTS) {
        await tx.insert(versions).values({
          id: newId("op"),
          projectId: project.id,
          revision: project.revision,
          name: `Before "${label}"`.slice(0, 200),
          auto: true,
          doc: project.doc,
        });
        await this.dropOldVersions(tx, project.id);
      }
      return this.write(tx, project, doc, {
        kind: "edit",
        userId: input.ownerId,
        author: input.author,
        label,
        groupId: input.groupId,
        clientId,
        commitId,
        ops,
        effects,
      });
    });
  }

  /** The revision that this commit made, if it was saved. */
  async savedAs(projectId: string, commitId: string, db: Db | Tx = this.db) {
    const [row] = await db
      .select({ revision: revisions.revision })
      .from(revisions)
      .where(and(eq(revisions.projectId, projectId), eq(revisions.commitId, commitId)));
    return row?.revision;
  }

  private async refuseClash(
    tx: Tx,
    projectId: string,
    { baseRevision, groupId }: CommitInput,
    effects: Effect[],
  ) {
    const newer = await tx
      .select({ effects: revisions.effects })
      .from(revisions)
      .where(
        and(
          eq(revisions.projectId, projectId),
          gt(revisions.revision, baseRevision!),
          groupId ? or(isNull(revisions.groupId), ne(revisions.groupId, groupId)) : undefined,
        ),
      );
    const fields = (e: Effect) =>
      Object.keys(e.after ?? e.before ?? {}).map((field) => `${e.target}.${field}`);
    const touched = new Set(newer.flatMap((r) => r.effects.flatMap(fields)));
    const clash = effects.flatMap(fields).filter((f) => touched.has(f));
    if (clash.length) {
      throw changedMeanwhile(clash);
    }
    if (newer.some((r) => r.effects.some(movesTime))) throw changedMeanwhile();
  }

  /**
   * Reverses this person's newest edit that is not undone, with the rest of its group, or a chosen
   * group such as one agent turn, or the change that a revision belongs to. Without a choice, a
   * program goes only through what this person's programs did, never what anyone did by hand.
   * Anything changed again since then keeps its newer value. When later edits are in the way, it is
   * refused with
   * `undo_blocked`, or with `skip` the edit before it is undone instead. `by` is the group that
   * asked for it.
   */
  async undo(
    projectId: string,
    ownerId: string,
    options: {
      clientId?: string;
      groupId?: string;
      revision?: number;
      skip?: boolean;
      by?: string;
      /** As for `commit`: the same for every attempt at this one undo. */
      commitId?: string;
      /** A program that does this for its user. The history names it. */
      actor?: string;
    } = {},
  ): Promise<CommitResult> {
    return this.change(projectId, ownerId, async (tx, project) => {
      if (options.commitId && (await this.savedAs(projectId, options.commitId, tx))) {
        return unchanged(project);
      }
      const undoable = and(
        eq(revisions.projectId, projectId),
        eq(revisions.kind, "edit"),
        eq(revisions.undone, false),
      );
      const chosen = and(
        options.groupId ? eq(revisions.groupId, options.groupId) : undefined,
        options.revision ? eq(revisions.revision, options.revision) : undefined,
      );
      const wanted = [chosen ?? isBy(ownerId, project)];
      for (;;) {
        const [newest] = await tx
          .select()
          .from(revisions)
          .where(and(undoable, ...wanted))
          .orderBy(desc(revisions.revision))
          .limit(1);
        if (!newest) throw new AppError(409, "nothing_to_undo", "There is nothing to undo.");
        const { groupId } = newest;
        const group = groupId
          ? await tx
              .select()
              .from(revisions)
              .where(and(undoable, eq(revisions.groupId, groupId)))
              .orderBy(desc(revisions.revision))
          : [newest];
        const reversed = reverse(
          project.doc,
          group.map((r) => r.effects),
        );
        const by = options.actor ? `${options.actor}: ` : "";
        if (reversed) {
          return this.saveReversed(tx, project, reversed, {
            kind: "undo",
            userId: ownerId,
            label: `${by}Undo: ${newest.label.replace(by, "")}`,
            clientId: options.clientId,
            commitId: options.commitId,
            groupId: options.by,
            targets: group.map((r) => r.revision),
          });
        }
        if (!options.skip || chosen || wanted.length > MAX_SKIPPED) {
          throw blocked(newest.label);
        }
        wanted.push(
          groupId
            ? or(isNull(revisions.groupId), ne(revisions.groupId, groupId))!
            : ne(revisions.revision, newest.revision),
        );
      }
    });
  }

  /**
   * What this person could undo, newest first: the last revision of each change. With `actor`, only
   * what that program did, which is known by its name at the start of the label.
   */
  async undoable(projectId: string, ownerId: string, actor?: string): Promise<number[]> {
    const project = await this.get(projectId, ownerId);
    const rows = await this.db
      .select({ revision: max(revisions.revision).mapWith(Number) })
      .from(revisions)
      .where(
        and(
          eq(revisions.projectId, projectId),
          eq(revisions.kind, "edit"),
          eq(revisions.undone, false),
          isBy(ownerId, project),
          actor
            ? and(
                eq(revisions.author, "agent"),
                sql`starts_with(${revisions.label}, ${`${actor}: `})`,
              )
            : undefined,
        ),
      )
      .groupBy(sql`coalesce(${revisions.groupId}, ${revisions.revision}::text)`)
      .orderBy(desc(max(revisions.revision)))
      .limit(20);
    return rows.map((r) => r.revision);
  }

  /** Puts the project back to how it was before a group began, its own undos included. */
  async takeBack(projectId: string, ownerId: string, groupId: string) {
    const done = await this.editsInGroup(projectId, ownerId, groupId);
    if (!done.length) return;
    if (done.every((r) => r.kind === "edit")) {
      await this.undo(projectId, ownerId, { groupId });
      return;
    }
    await this.change(projectId, ownerId, async (tx, project) => {
      const inProject = eq(revisions.projectId, projectId);
      const rows = await tx
        .select()
        .from(revisions)
        .where(and(inProject, eq(revisions.groupId, groupId)))
        .orderBy(desc(revisions.revision));
      for (const { kind, label, effects, ...row } of rows) {
        const wasUndo = kind === "undo";
        const targets = wasUndo ? row.targets! : [row.revision];
        const [target] = await tx
          .select({ undone: revisions.undone })
          .from(revisions)
          .where(and(inProject, eq(revisions.revision, targets[0]!)));
        // Somebody has already reversed this one.
        if (target?.undone !== wasUndo) continue;
        const reversed = reverse(project.doc, [effects]);
        if (!reversed) throw blocked(label);
        const { doc, revision, updatedAt } = await this.saveReversed(tx, project, reversed, {
          kind: wasUndo ? "redo" : "undo",
          userId: ownerId,
          label: wasUndo ? label.replace("Undo", "Redo") : `Undo: ${label}`,
          targets,
        });
        project = { ...project, doc, revision, updatedAt };
      }
      return unchanged(project);
    });
  }

  /**
   * Brings back what this person's last undo reversed. A new edit of theirs after an undo ends the
   * chance to redo. For a program, only what programs did counts, as for `undo`.
   */
  async redo(
    projectId: string,
    ownerId: string,
    { clientId, commitId }: { clientId?: string; commitId?: string } = {},
  ): Promise<CommitResult> {
    return this.change(projectId, ownerId, async (tx, project) => {
      if (commitId && (await this.savedAs(projectId, commitId, tx))) return unchanged(project);
      const byProgram = ofPrograms();
      // Without what they changed, which can be large and is needed of one only.
      const { revision, kind, author, label, targets } = revisions;
      const rows = await tx
        .select({ revision, kind, author, label, targets })
        .from(revisions)
        .where(
          and(
            eq(revisions.projectId, projectId),
            isOf(ownerId, project),
            // Undos and redos by a person still count: they decide what is undone now.
            byProgram && or(byProgram, ne(revisions.kind, "edit")),
          ),
        )
        .orderBy(desc(revisions.revision))
        .limit(1000);
      const settled = new Set<number>();
      let last: (typeof rows)[number] | undefined;
      for (const row of rows) {
        if (row.kind === "edit") break;
        const targets = row.targets ?? [];
        const newest = !targets.some((target) => settled.has(target));
        for (const target of targets) settled.add(target);
        if (newest && row.kind === "undo" && (!byProgram || row.author === "agent")) {
          last = row;
          break;
        }
      }
      if (!last?.targets) throw new AppError(409, "nothing_to_redo", "There is nothing to redo.");
      const [undo] = await tx
        .select({ effects: revisions.effects })
        .from(revisions)
        .where(and(eq(revisions.projectId, projectId), eq(revisions.revision, last.revision)));
      const reversed = reverse(project.doc, [undo!.effects]);
      if (!reversed) {
        const text = `Later edits are in the way of "${last.label.replace("Undo", "Redo")}".`;
        throw new AppError(409, "redo_blocked", text);
      }
      return this.saveReversed(tx, project, reversed, {
        kind: "redo",
        userId: ownerId,
        label: last.label.replace("Undo", "Redo"),
        clientId,
        commitId,
        targets: last.targets,
      });
    });
  }

  private async saveReversed(
    tx: Tx,
    project: Project,
    { doc, kept }: { doc: ProjectDoc; kept: number },
    change: {
      kind: "undo" | "redo";
      userId: string;
      label: string;
      clientId?: string;
      commitId?: string;
      groupId?: string;
      targets: number[];
    },
  ): Promise<Written> {
    await this.mark(tx, project.id, change.targets, change.kind === "undo");
    const written = await this.write(tx, project, doc, {
      kind: change.kind,
      userId: change.userId,
      author: author(),
      label: change.label,
      clientId: change.clientId,
      commitId: change.commitId,
      groupId: change.groupId,
      ops: [],
      effects: diffDocs(project.doc, doc),
      targets: change.targets,
    });
    return { ...written, kept };
  }

  private mark(tx: Tx, projectId: string, targets: number[], undone: boolean) {
    return tx
      .update(revisions)
      .set({ undone })
      .where(and(eq(revisions.projectId, projectId), inArray(revisions.revision, targets)));
  }

  /** Changes after a revision, as effects a browser can apply to catch up. */
  async changesSince(projectId: string, ownerId: string, revision: number) {
    await this.get(projectId, ownerId);
    return this.db
      .select({
        revision: revisions.revision,
        kind: revisions.kind,
        author: revisions.author,
        label: revisions.label,
        clientId: revisions.clientId,
        effects: revisions.effects,
      })
      .from(revisions)
      .where(and(eq(revisions.projectId, projectId), gt(revisions.revision, revision)))
      .orderBy(asc(revisions.revision))
      .limit(PAGE.changes);
  }

  /** What a group, such as one agent turn, has done and not taken back, oldest first. */
  async editsInGroup(projectId: string, ownerId: string, groupId: string) {
    await this.get(projectId, ownerId);
    return this.db
      .select({ revision: revisions.revision, kind: revisions.kind, label: revisions.label })
      .from(revisions)
      .where(
        and(
          eq(revisions.projectId, projectId),
          eq(revisions.groupId, groupId),
          eq(revisions.undone, false),
        ),
      )
      .orderBy(asc(revisions.revision));
  }

  async history(projectId: string, ownerId: string, before?: number) {
    const project = await this.get(projectId, ownerId);
    return this.db
      .select({
        revision: revisions.revision,
        kind: revisions.kind,
        author: revisions.author,
        label: revisions.label,
        groupId: revisions.groupId,
        undone: revisions.undone,
        mine: sql<boolean>`${isBy(ownerId, project)}`,
        person: user.name,
        createdAt: revisions.createdAt,
      })
      .from(revisions)
      .leftJoin(user, eq(user.id, sql`coalesce(${revisions.userId}, ${project.ownerId})`))
      .where(
        and(
          eq(revisions.projectId, projectId),
          before === undefined ? undefined : lt(revisions.revision, before),
        ),
      )
      .orderBy(desc(revisions.revision))
      .limit(PAGE.history);
  }

  async listVersions(projectId: string, ownerId: string) {
    await this.get(projectId, ownerId);
    return this.db
      .select({
        id: versions.id,
        revision: versions.revision,
        name: versions.name,
        auto: versions.auto,
        createdAt: versions.createdAt,
      })
      .from(versions)
      .where(eq(versions.projectId, projectId))
      .orderBy(desc(versions.createdAt));
  }

  async saveVersion(projectId: string, ownerId: string, name: string, auto = false) {
    const project = await this.get(projectId, ownerId, "edit");
    const [row] = await this.db.transaction(async (tx) => {
      await requireRight(tx, ownerId, projectId, "edit");
      return tx
        .insert(versions)
        .values({
          id: newId("op"),
          projectId,
          revision: project.revision,
          name,
          auto,
          doc: project.doc,
        })
        .returning({
          id: versions.id,
          revision: versions.revision,
          name: versions.name,
          auto: versions.auto,
          createdAt: versions.createdAt,
        });
    });
    if (auto) await this.dropOldVersions(this.db, projectId);
    return row!;
  }

  private async dropOldVersions(db: Db | Tx, projectId: string) {
    const old = await db
      .select({ id: versions.id })
      .from(versions)
      .where(and(eq(versions.projectId, projectId), eq(versions.auto, true)))
      .orderBy(desc(versions.createdAt))
      .offset(MAX_AUTO_VERSIONS);
    if (old.length)
      await db.delete(versions).where(
        inArray(
          versions.id,
          old.map((v) => v.id),
        ),
      );
  }

  /** Goes back to a version as a new edit, so it can itself be undone. */
  async restoreVersion(projectId: string, ownerId: string, versionId: string, clientId?: string) {
    await this.get(projectId, ownerId);
    const [version] = await this.db
      .select()
      .from(versions)
      .where(and(eq(versions.id, versionId), eq(versions.projectId, projectId)));
    if (!version) throw notFound("Version");
    return this.commit({
      projectId,
      ownerId,
      ops: [{ type: "doc.restore", doc: ProjectDoc.parse(version.doc) }],
      label: `Restore "${version.name}"`,
      author: author(),
      clientId,
    });
  }
}

/** Edits from before others could join are the owner's. */
const isOf = (userId: string, project: Pick<Project, "ownerId">) =>
  sql`coalesce(${revisions.userId}, ${project.ownerId}) = ${userId}`;

/**
 * What undo and redo go through when nothing is chosen: each person's own, or one would take back
 * what another has just done. For a program, only what programs did for that person.
 */
const isBy = (userId: string, project: Pick<Project, "ownerId">) =>
  and(isOf(userId, project), ofPrograms());

/** Takes back changes, newest first, or returns nothing when later edits are in the way. */
const blocked = (label: string) =>
  new AppError(409, "undo_blocked", `Later edits are in the way of undoing "${label}".`);

function reverse(doc: ProjectDoc, changes: Effect[][]) {
  const held = new Set<string>();
  let kept = 0;
  try {
    for (const effects of changes) {
      const result = revertEffects(doc, effects, held);
      doc = result.doc;
      kept += result.kept;
    }
  } catch (error) {
    if (error instanceof OpError) return undefined;
    throw error;
  }
  return { doc, kept };
}

const unchanged = ({ revision, doc, updatedAt }: Project): Written => ({
  ...{ revision, doc, updatedAt },
  effects: [],
});

/** An API key acts for a program, not for a person at the keyboard. Jobs remember the key. */
export const author = (): RevisionAuthor => (currentKeyId() ? "agent" : "user");

/**
 * While a program asks.
 * shortcut: all programs and the chat count as one, tell them apart when revisions keep the key.
 */
const ofPrograms = () => (currentKeyId() ? eq(revisions.author, "agent") : undefined);

/** The first picture or video that is seen: its thumbnail stands for the project in lists. */
function coverOf(doc: ProjectDoc): string | null {
  const clips = doc.tracks
    .filter((track) => !track.hidden)
    .flatMap((track) => track.clips)
    .filter((clip) => clip.type === "video" || clip.type === "image");
  const [first] = clips.sort((a, b) => a.startMs - b.startMs);
  return first?.assetId ?? null;
}

/** After this, a time that somebody has in mind may point at another moment of the video. */
const movesTime = ({ target, before, after }: Effect) =>
  target.startsWith("clip:") &&
  (!before || !after || ["startMs", "durationMs", "inMs", "speed"].some((f) => f in after));

const changedMeanwhile = (fields: string[] = []) =>
  new AppError(
    409,
    "changed_meanwhile",
    `This was changed in the meantime${fields.length ? `: ${fields.slice(0, 5).join(", ")}` : ""}. Read the project again before editing it.`,
  );

/** Turns a refused edit into a response the editor and agents can act on. */
function explain<T>(edit: () => T): T {
  try {
    return edit();
  } catch (error) {
    if (error instanceof OpError) throw new AppError(422, error.code, error.message);
    throw error;
  }
}
