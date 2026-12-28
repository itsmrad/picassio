import { and, eq, inArray, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { apiKeys, assets, projectAssets, projectMembers, projects } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import { currentKeyId } from "./current.ts";

/** A project has one owner. Everyone else in it was invited. */
export type Role = "owner" | "editor" | "viewer";
export type InvitedRole = Exclude<Role, "owner">;
export type Right = "read" | "edit" | "own";

const RIGHTS: Record<Right, Role[]> = {
  read: ["owner", "editor", "viewer"],
  edit: ["owner", "editor"],
  own: ["owner"],
};

/** Any project as `here`. For an episode also its series, and as `parent` the project that is in. */
const withParent = sql`projects here left join series within on within.id = here.series_id
  left join projects parent on parent.id = within.project_id`;
const since = sql`least(here.deleted_at, within.deleted_at, parent.deleted_at)`;

/** The project whose people may work here: for an episode, the one that its series is in. */
export const rootOf = (projectId: SQLWrapper | string) => sql<string>`(
  select coalesce(parent.id, here.id) from ${withParent} where here.id = ${projectId})`;

/**
 * Whether something is in a project or in an episode of its series, also those in the bin. An array,
 * and not `in (select ...)`: with that, Postgres can pass over a row that somebody else is changing.
 */
export const inFamily = (
  column: SQLWrapper,
  projectId: SQLWrapper | string,
) => sql`${column} = any(array(
  select ${projectId}::text
  union all select e.id from projects e join series within on within.id = e.series_id
    where within.project_id = ${projectId}))`;

/**
 * Since when a project is in the bin, or null. An episode is there with its series or its parent.
 * It keeps no mark of that, so whatever is restored brings back exactly what went with it.
 */
export const goneAt = (projectId: SQLWrapper | string) =>
  sql<Date | null>`(select ${since} from ${withParent} where here.id = ${projectId})`;
export const isThere = (projectId: SQLWrapper | string) => sql`${goneAt(projectId)} is null`;

/**
 * What a person is in a project, or null. The only place that decides it: every query and every
 * check below asks this. A project in the bin is there only for its owner.
 */
export const roleIn = (userId: string, projectId: SQLWrapper | string) => sql<Role | null>`(
  select case when here.owner_id = ${userId} then 'owner' when ${since} is null then (
    select m.role from project_members m
    where m.project_id = coalesce(parent.id, here.id) and m.user_id = ${userId}
  ) end from ${withParent} where here.id = ${projectId})`;

/** For a `where`: whether this person may read, edit, or own the project. */
export const may = (userId: string, right: Right, projectId: SQLWrapper | string): SQL =>
  sql`${roleIn(userId, projectId)} in ${RIGHTS[right]}`;

export function refuseUnless(right: Right, role: Role) {
  if (RIGHTS[right].includes(role)) return;
  if (right === "own") {
    throw new AppError(403, "owner_only", "Only the owner of this project can do this.");
  }
  throw viewOnly();
}

const viewOnly = () =>
  new AppError(
    403,
    "view_only",
    "You can only view this. Ask the project's owner to let you edit.",
  );

/**
 * Refuses a person without this right. Outsiders get the same 404 as for a project that does not
 * exist. Inside a transaction, a member stays one until it ends: whoever removes them waits.
 */
export async function requireRight(
  db: Db | Tx,
  userId: string,
  projectId: string,
  right: Right,
): Promise<Role> {
  const ask = async () => {
    const [row] = await db
      .select({ role: roleIn(userId, projectId) })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row?.role;
  };
  let role = await ask();
  if (role && role !== "owner" && right !== "read") {
    const { projectId: id, userId: member } = projectMembers;
    await db
      .select()
      .from(projectMembers)
      .where(and(eq(id, rootOf(projectId)), eq(member, userId)))
      .for("share");
    // Again, because the wait may have been for their removal.
    role = await ask();
  }
  if (!role) throw notFound("Project");
  refuseUnless(right, role);
  return role;
}

/** For a `where` on `assets`: a person's own files, and those in projects they can see. */
export const mayReadAsset = (userId: string): SQL => sql`(
  (${assets.ownerId} = ${userId} and ${assets.projectId} is null)
  or ${may(userId, "read", assets.projectId)}
  or exists (select 1 from project_assets g
    where g.asset_id = ${assets.id} and ${may(userId, "read", sql`g.project_id`)}))`;

/**
 * The project in which this person may work on a file they can see: the one it was added in, or
 * else one that uses it. Null for a file of their own that is in no project.
 */
export async function placeToEdit(
  db: Db | Tx,
  userId: string,
  asset: { id: string; ownerId: string; projectId: string | null },
): Promise<string | null> {
  if (!asset.projectId && asset.ownerId === userId) return null;
  const home = sql`${projects.id} = ${asset.projectId}`;
  const keyId = currentKeyId();
  const [place] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        sql`(${home} or exists (select 1 from project_assets g
          where g.project_id = ${projects.id} and g.asset_id = ${asset.id}))`,
        may(userId, "edit", projects.id),
        // A key for one project spends in no other.
        keyId
          ? sql`not exists (select 1 from ${apiKeys} where ${apiKeys.id} = ${keyId}
            and ${apiKeys.projectId} <> ${projects.id})`
          : undefined,
      ),
    )
    .orderBy(sql`(${home}) is true desc`)
    .limit(1);
  if (!place) throw viewOnly();
  return place.id;
}

/**
 * Lets the others in a shared project read files that `ownerId` put into it. Only files that are
 * theirs to give: one from a project they were invited to would stay readable after they left it.
 */
export async function shareFiles(tx: Tx, projectId: string, ownerId: string, assetIds: SQL) {
  await tx.execute(sql`
    insert into ${projectAssets} (project_id, asset_id)
    select ${projectId}, a.id from assets a
    where a.id in ${assetIds} and a.owner_id = ${ownerId}
      and a.project_id is distinct from ${projectId}
      and (a.project_id is null
        or a.project_id in (select q.id from projects q where q.owner_id = ${ownerId}))
      and exists (select 1 from project_members m where m.project_id = ${rootOf(projectId)})
    on conflict do nothing`);
}

/**
 * Checks and shares files that an edit has just put into a project. A member may name only their own
 * files, those already here, and those in the project or the episodes it belongs with, which have the
 * same people: whatever else they name, the owner could share later without knowing.
 * A file that was here before comes back as it was, readable or not.
 */
export async function shareAdded(
  tx: Tx,
  project: { id: string; role: Role; revision: number },
  userId: string,
  added: string[],
) {
  const root = rootOf(project.id);
  const here = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(
      and(
        inArray(assets.id, added),
        sql`(${inFamily(assets.projectId, root)} or exists (select 1 from project_assets g
          where g.asset_id = ${assets.id} and ${inFamily(sql`g.project_id`, root)}))`,
      ),
    );
  if (here.length) {
    // So that it stays readable here when the episode it came from is gone for good.
    await tx.execute(sql`
      insert into ${projectAssets} (project_id, asset_id)
      select ${project.id}, a.id from assets a
      where a.id in ${here.map((row) => row.id)} and a.project_id is distinct from ${project.id}
      on conflict do nothing`);
  }
  let fresh = without(added, here);
  if (!fresh.length) return;
  if (project.role === "owner") return shareFiles(tx, project.id, userId, sql`${fresh}`);
  const before = await tx
    .select({ id: sql<string>`used.id` })
    .from(sql`${filesBefore(project)} as used(id)`)
    .where(sql`used.id in ${fresh}`);
  fresh = without(fresh, before);
  if (!fresh.length) return;
  const own = and(inArray(assets.id, fresh), eq(assets.ownerId, userId), mayReadAsset(userId));
  if ((await tx.$count(assets, own)) !== fresh.length) {
    const text = "This file is not in this project. Use a file of your own, or one that is here.";
    throw new AppError(403, "not_shared", text);
  }
  await shareFiles(tx, project.id, userId, sql`${fresh}`);
}

const without = (ids: string[], rows: { id: string }[]) =>
  ids.filter((id) => !rows.some((row) => row.id === id));

const filesBefore = ({ id, revision }: { id: string; revision: number }) => sql`(
  select jsonb_object_keys(v.doc->'assets') from versions v where v.project_id = ${id}
  union select substr(e->>'target', 7) from revisions r, jsonb_array_elements(r.effects) e
    where r.project_id = ${id} and r.revision <= ${revision} and starts_with(e->>'target', 'asset:'))`;

/**
 * Before a person leaves a project: files they added there, or in its episodes, still work in projects
 * of their own.
 */
export async function keepOwnUploads(tx: Tx, projectId: string, userId: string) {
  await tx.execute(sql`
    insert into ${projectAssets} (project_id, asset_id)
    select p.id, a.id from projects p join assets a
      on ${inFamily(sql`a.project_id`, projectId)} and a.owner_id = ${userId}
    where p.owner_id = ${userId} and a.id in ${filesEverIn(sql`p.id`)}
    on conflict do nothing`);
}

/**
 * Before a project is gone for good: files of others in it still work in its owner's other projects,
 * such as a duplicate. A union and not an "or", so that the indexes find the files.
 */
export async function keepForOwner(tx: Tx, projectId: string) {
  await tx.execute(sql`
    insert into ${projectAssets} (project_id, asset_id)
    select other.id, a.id from projects p
    join projects other on other.owner_id = p.owner_id and other.id <> p.id
    join assets a on a.owner_id <> p.owner_id and a.id in (
      select id from assets where project_id = ${projectId}
      union select asset_id from project_assets where project_id = ${projectId})
    where p.id = ${projectId} and a.id in ${filesEverIn(sql`other.id`)}
    on conflict do nothing`);
}

/** Every file that a project uses, or used at some time, so that undo brings nothing unreadable. */
export const filesEverIn = (projectId: SQL | string) => sql`(
  select jsonb_object_keys(f.doc->'assets') from projects f where f.id = ${projectId}
  union select jsonb_object_keys(v.doc->'assets') from versions v where v.project_id = ${projectId}
  union select substr(e->>'target', 7) from revisions r, jsonb_array_elements(r.effects) e
    where r.project_id = ${projectId} and starts_with(e->>'target', 'asset:'))`;
