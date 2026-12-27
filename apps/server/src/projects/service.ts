import {
  applyOps,
  applyPatches,
  Canvas,
  emptyProject,
  newId,
  type Op,
  OpError,
  type ProjectDoc,
  projectDurationMs,
} from "@picassio/core";
import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import type { Database, Tx } from "../db/client.ts";
import { projects, type RevisionAuthor, revisions, versions } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";

export type Project = typeof projects.$inferSelect;

export interface CommitInput {
  projectId: string;
  ownerId: string;
  ops: Op[];
  /** Short description for the history list, such as "Trim clip". */
  label: string;
  author: RevisionAuthor;
  groupId?: string;
  clientId?: string;
}

export interface CommitResult {
  revision: number;
  doc: ProjectDoc;
}

/** Automatic checkpoints kept per project. Named versions are never removed. */
const MAX_AUTO_VERSIONS = 50;

export class Projects {
  private readonly database: Database;
  private readonly events: Events;

  constructor(database: Database, events: Events) {
    this.database = database;
    this.events = events;
  }

  private get db() {
    return this.database.db;
  }

  async list(ownerId: string) {
    return this.db
      .select({
        id: projects.id,
        name: projects.name,
        durationMs: projects.durationMs,
        coverAssetId: projects.coverAssetId,
        canvas: projects.doc,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
      })
      .from(projects)
      .where(and(eq(projects.ownerId, ownerId), isNull(projects.deletedAt)))
      .orderBy(desc(projects.updatedAt))
      .then((rows) => rows.map((r) => ({ ...r, canvas: r.canvas.canvas })));
  }

  async create(ownerId: string, name: string, canvas: Partial<Canvas> = {}): Promise<Project> {
    const doc = emptyProject(canvas);
    Canvas.parse(doc.canvas);
    return this.insert(ownerId, name, doc);
  }

  private async insert(ownerId: string, name: string, doc: ProjectDoc, cover?: string | null) {
    const [row] = await this.db
      .insert(projects)
      .values({
        id: newId("prj"),
        ownerId,
        name,
        doc,
        durationMs: projectDurationMs(doc),
        coverAssetId: cover ?? null,
      })
      .returning();
    return row!;
  }

  /** The project, or a 404 that does not reveal whether someone else owns it. */
  async get(projectId: string, ownerId: string): Promise<Project> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.ownerId, ownerId), isNull(projects.deletedAt)),
      );
    if (!row) throw notFound("Project");
    return row;
  }

  async rename(projectId: string, ownerId: string, name: string) {
    await this.get(projectId, ownerId);
    await this.db.update(projects).set({ name }).where(eq(projects.id, projectId));
    await this.events.publish({ ownerId, projectId, type: "project.renamed", data: { name } });
  }

  async duplicate(projectId: string, ownerId: string) {
    const source = await this.get(projectId, ownerId);
    return this.insert(ownerId, `${source.name} copy`, source.doc, source.coverAssetId);
  }

  /** Moves to the bin. `restore` brings it back. */
  async remove(projectId: string, ownerId: string) {
    await this.get(projectId, ownerId);
    await this.db.update(projects).set({ deletedAt: new Date() }).where(eq(projects.id, projectId));
  }

  async listRemoved(ownerId: string) {
    const rows = await this.db
      .select({ id: projects.id, name: projects.name, deletedAt: projects.deletedAt })
      .from(projects)
      .where(eq(projects.ownerId, ownerId))
      .orderBy(desc(projects.deletedAt));
    return rows.filter((r) => r.deletedAt);
  }

  async restore(projectId: string, ownerId: string) {
    const [row] = await this.db
      .update(projects)
      .set({ deletedAt: null })
      .where(and(eq(projects.id, projectId), eq(projects.ownerId, ownerId)))
      .returning({ id: projects.id });
    if (!row) throw notFound("Project");
  }

  /** Locks the project so that revisions are written one at a time. */
  private async lock(tx: Tx, projectId: string, ownerId: string): Promise<Project> {
    const [row] = await tx
      .select()
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.ownerId, ownerId), isNull(projects.deletedAt)),
      )
      .for("update");
    if (!row) throw notFound("Project");
    return row;
  }

  private async write(
    tx: Tx,
    project: Project,
    doc: ProjectDoc,
    row: Omit<typeof revisions.$inferInsert, "projectId" | "revision">,
  ): Promise<CommitResult> {
    const revision = project.revision + 1;
    await tx.insert(revisions).values({ ...row, projectId: project.id, revision });
    await tx
      .update(projects)
      .set({ doc, revision, durationMs: projectDurationMs(doc) })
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
    return { revision, doc };
  }

  /**
   * Applies operations to the newest revision. Operations name things by id, so an edit made on a
   * slightly older revision still applies; one that no longer makes sense is refused.
   */
  async commit(input: CommitInput): Promise<CommitResult> {
    return this.db.transaction(async (tx) => {
      const project = await this.lock(tx, input.projectId, input.ownerId);
      const { doc, patches, inverse } = applyOrExplain(project.doc, input.ops);
      if (patches.length === 0) return { revision: project.revision, doc: project.doc };
      return this.write(tx, project, doc, {
        kind: "edit",
        author: input.author,
        label: input.label,
        groupId: input.groupId,
        clientId: input.clientId,
        ops: input.ops,
        patches,
        inverse,
      });
    });
  }

  /** Reverses the newest edit that is not undone, together with the rest of its group. */
  async undo(projectId: string, ownerId: string, clientId?: string): Promise<CommitResult> {
    return this.db.transaction(async (tx) => {
      const project = await this.lock(tx, projectId, ownerId);
      const done = await tx
        .select()
        .from(revisions)
        .where(
          and(
            eq(revisions.projectId, projectId),
            eq(revisions.kind, "edit"),
            eq(revisions.undone, false),
          ),
        )
        .orderBy(desc(revisions.revision))
        .limit(500);
      const newest = done[0];
      if (!newest) throw new AppError(409, "nothing_to_undo", "There is nothing to undo.");
      const group = [newest];
      for (const row of done.slice(1)) {
        if (!newest.groupId || row.groupId !== newest.groupId) break;
        group.push(row);
      }
      const inverse = group.flatMap((r) => r.inverse);
      const targets = group.map((r) => r.revision);
      await this.mark(tx, projectId, targets, true);
      return this.write(tx, project, applyPatches(project.doc, inverse), {
        kind: "undo",
        author: "user",
        label: `Undo: ${newest.label}`,
        clientId,
        ops: [],
        patches: inverse,
        inverse: [],
        targets,
      });
    });
  }

  /** Brings back what the last undo reversed. A new edit after an undo ends the chance to redo. */
  async redo(projectId: string, ownerId: string, clientId?: string): Promise<CommitResult> {
    return this.db.transaction(async (tx) => {
      const project = await this.lock(tx, projectId, ownerId);
      const rows = await tx
        .select()
        .from(revisions)
        .where(eq(revisions.projectId, projectId))
        .orderBy(desc(revisions.revision))
        .limit(1000);
      let skip = 0;
      let last: (typeof rows)[number] | undefined;
      for (const row of rows) {
        if (row.kind === "edit") break;
        if (row.kind === "redo") skip++;
        else if (skip > 0) skip--;
        else {
          last = row;
          break;
        }
      }
      if (!last?.targets) throw new AppError(409, "nothing_to_redo", "There is nothing to redo.");
      const edits = await tx
        .select()
        .from(revisions)
        .where(and(eq(revisions.projectId, projectId), inArray(revisions.revision, last.targets)))
        .orderBy(asc(revisions.revision));
      const patches = edits.flatMap((r) => r.patches);
      await this.mark(tx, projectId, last.targets, false);
      return this.write(tx, project, applyPatches(project.doc, patches), {
        kind: "redo",
        author: "user",
        label: `Redo: ${edits.at(-1)!.label}`,
        clientId,
        ops: [],
        patches,
        inverse: [],
        targets: last.targets,
      });
    });
  }

  private mark(tx: Tx, projectId: string, targets: number[], undone: boolean) {
    return tx
      .update(revisions)
      .set({ undone })
      .where(and(eq(revisions.projectId, projectId), inArray(revisions.revision, targets)));
  }

  /** Changes after a revision, as patches a browser can apply to catch up. */
  async changesSince(projectId: string, ownerId: string, revision: number) {
    await this.get(projectId, ownerId);
    return this.db
      .select({
        revision: revisions.revision,
        kind: revisions.kind,
        author: revisions.author,
        label: revisions.label,
        clientId: revisions.clientId,
        patches: revisions.patches,
      })
      .from(revisions)
      .where(and(eq(revisions.projectId, projectId), gt(revisions.revision, revision)))
      .orderBy(asc(revisions.revision))
      .limit(500);
  }

  async history(projectId: string, ownerId: string, limit = 200) {
    await this.get(projectId, ownerId);
    return this.db
      .select({
        revision: revisions.revision,
        kind: revisions.kind,
        author: revisions.author,
        label: revisions.label,
        groupId: revisions.groupId,
        undone: revisions.undone,
        createdAt: revisions.createdAt,
      })
      .from(revisions)
      .where(eq(revisions.projectId, projectId))
      .orderBy(desc(revisions.revision))
      .limit(limit);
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
    const project = await this.get(projectId, ownerId);
    const [row] = await this.db
      .insert(versions)
      .values({
        id: newId("op"),
        projectId,
        revision: project.revision,
        name,
        auto,
        doc: project.doc,
      })
      .returning({ id: versions.id, revision: versions.revision, name: versions.name });
    if (auto) {
      const old = await this.db
        .select({ id: versions.id })
        .from(versions)
        .where(and(eq(versions.projectId, projectId), eq(versions.auto, true)))
        .orderBy(desc(versions.createdAt))
        .offset(MAX_AUTO_VERSIONS);
      if (old.length)
        await this.db.delete(versions).where(
          inArray(
            versions.id,
            old.map((v) => v.id),
          ),
        );
    }
    return row!;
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
      ops: [{ type: "doc.restore", doc: version.doc }],
      label: `Restore "${version.name}"`,
      author: "user",
      clientId,
    });
  }
}

function applyOrExplain(doc: ProjectDoc, ops: Op[]) {
  try {
    return applyOps(doc, ops);
  } catch (error) {
    if (error instanceof OpError) throw new AppError(422, error.code, error.message);
    throw error;
  }
}
