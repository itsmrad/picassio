import { createHash, randomBytes } from "node:crypto";
import { newId } from "@picassio/core";
import { and, asc, eq, gt, inArray, isNull, lte, type SQL, sql } from "drizzle-orm";
import type { Logger } from "pino";
import { z } from "zod";
import { type Asker, lockAsker } from "../access/asker.ts";
import { Limits } from "../access/limits.ts";
import {
  filesEverIn,
  type InvitedRole,
  inFamily,
  keepOwnUploads,
  type Right,
  requireRight,
  rootOf,
  shareFiles,
} from "../access/project.ts";
import { HANDED_OVER } from "../assets/service.ts";
import type { Database, Tx } from "../db/client.ts";
import { assets, jobs, projectInvites, projectMembers, projects, user } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import { type Jobs, ofKind } from "../jobs/queue.ts";
import { createMail } from "../mail.ts";
import type { Runs } from "../studio/runs.ts";

export const Invited = z.object({
  email: z.email().max(254).toLowerCase(),
  role: z.enum(["editor", "viewer"]),
});

const INVITE_DAYS = 7;
const MAX_PEOPLE = 50;
/** So that nobody can fill an inbox, or send to many, through this server. */
const INVITES_AN_HOUR = 30;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const isMember = (projectId: string, userId: string | typeof user.id) =>
  and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId));

/** Who works on a project besides its owner, and how they come and go. */
export class People {
  private readonly deps: {
    config: Config;
    database: Database;
    events: Events;
    jobs: Jobs;
    runs: Runs;
    log: Logger;
  };
  private readonly limits = new Limits();
  private readonly mail: ReturnType<typeof createMail>;

  constructor(deps: People["deps"]) {
    this.deps = deps;
    // Without a mail server the owner gets the link and passes it on.
    this.mail = deps.config.SMTP_URL ? createMail(deps.config, deps.log) : undefined;
  }

  private get db() {
    return this.deps.database.db;
  }

  /**
   * Everyone in the project sees who else is. Only the owner sees who is still invited. An episode
   * has the people of its project, and is no place to invite or remove any.
   */
  async list(projectId: string, userId: string) {
    const role = await this.right(projectId, userId, "read");
    const person = { userId: user.id, name: user.name, email: user.email };
    const [owner] = await this.db
      .select(person)
      .from(projects)
      .innerJoin(user, eq(user.id, projects.ownerId))
      .where(eq(projects.id, projectId));
    const members = await this.db
      .select({ ...person, role: projectMembers.role })
      .from(projectMembers)
      .innerJoin(user, eq(user.id, projectMembers.userId))
      .where(eq(projectMembers.projectId, rootOf(projectId)))
      .orderBy(asc(projectMembers.createdAt));
    const { id, email, expiresAt } = projectInvites;
    const invites =
      role === "owner"
        ? await this.db
            .select({ id, email, role: projectInvites.role, expiresAt })
            .from(projectInvites)
            .where(and(eq(projectInvites.projectId, projectId), gt(expiresAt, sql`now()`)))
            .orderBy(asc(projectInvites.createdAt))
        : [];
    return { role, people: [{ ...owner!, role: "owner" as const }, ...members], invites };
  }

  /** Inviting an address again makes a new link and ends the old one. */
  async invite(projectId: string, asker: Asker, { email, role }: z.infer<typeof Invited>) {
    await this.hasPeople(projectId, asker.userId, "own");
    if (this.limits.take(asker.userId, INVITES_AN_HOUR, 3600_000)) {
      throw new AppError(429, "too_many", "You have sent many invitations. Try again in an hour.");
    }
    const token = randomBytes(32).toString("base64url");
    const invite = await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      const ofProject = eq(projectInvites.projectId, projectId);
      await tx
        .delete(projectInvites)
        .where(and(ofProject, lte(projectInvites.expiresAt, sql`now()`)));
      const known = await tx
        .select({ id: user.id })
        .from(user)
        .leftJoin(projectMembers, isMember(projectId, user.id))
        .where(
          and(
            eq(user.email, email),
            sql`(${user.id} = ${asker.userId} or ${projectMembers.userId} is not null)`,
          ),
        );
      if (known.length) {
        throw new AppError(409, "already_here", "This person is already in the project.");
      }
      const count =
        (await tx.$count(projectMembers, eq(projectMembers.projectId, projectId))) +
        (await tx.$count(projectInvites, ofProject));
      if (count >= MAX_PEOPLE) {
        const text = `A project can have ${MAX_PEOPLE} people and open invitations. Remove one first.`;
        throw new AppError(422, "too_many_people", text);
      }
      const values = {
        id: newId("inv"),
        role,
        hash: hash(token),
        expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 3600_000),
      };
      const [row] = await tx
        .insert(projectInvites)
        .values({ projectId, email, ...values })
        .onConflictDoUpdate({
          target: [projectInvites.projectId, projectInvites.email],
          set: values,
        })
        .returning();
      return row!;
    });
    // After #, which browsers do not send, so that the secret is in no log on the way.
    const link = new URL(`/join#${token}`, this.deps.config.APP_URL).href;
    this.mail?.(email, "invite", link);
    const { id, expiresAt } = invite;
    return { id, email, role, expiresAt, link: this.mail ? null : link };
  }

  async dropInvite(projectId: string, userId: string, inviteId: string) {
    await this.right(projectId, userId, "own");
    const [gone] = await this.db
      .delete(projectInvites)
      .where(and(eq(projectInvites.id, inviteId), eq(projectInvites.projectId, projectId)))
      .returning();
    if (!gone) throw notFound("Invitation");
  }

  /** After a password reset: whoever had the account may have invited themselves. */
  async dropInvites(ownerId: string, tx: Database["db"] | Tx = this.db) {
    const theirs = tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.ownerId, ownerId));
    await tx.delete(projectInvites).where(inArray(projectInvites.projectId, theirs));
  }

  private async find(token: string, tx: Database["db"] | Tx = this.db) {
    const [found] = await tx
      .select({ invite: projectInvites, projectName: projects.name, ownerId: projects.ownerId })
      .from(projectInvites)
      .innerJoin(projects, eq(projects.id, projectInvites.projectId))
      .where(
        and(
          eq(projectInvites.hash, hash(token)),
          gt(projectInvites.expiresAt, sql`now()`),
          isNull(projects.deletedAt),
        ),
      );
    if (!found) {
      const text =
        "This invitation has ended or was used already. If you joined, the project is in your list. If not, ask for a new one.";
      throw new AppError(404, "no_invite", text);
    }
    return found;
  }

  /** What the page of the link shows before the person says yes. */
  async look(token: string, userId: string) {
    const { invite, projectName, ownerId } = await this.find(token);
    const names = await this.db
      .select()
      .from(user)
      .where(inArray(user.id, [ownerId, userId]));
    const byId = (id: string) => names.find((one) => one.id === id)!;
    return {
      ...{ projectName, email: invite.email, role: invite.role, ownerName: byId(ownerId).name },
      isForYou: byId(userId).email.toLowerCase() === invite.email,
    };
  }

  async accept(token: string, asker: Asker) {
    const { userId } = asker;
    return this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      const { projectId } = (await this.find(token, tx)).invite;
      // Edits of the owner wait, so that `shareFiles` misses none of the files they add. The project
      // comes first, because a new episode waits for that one. Then all episodes that there are.
      const lock = (which: SQL) =>
        tx
          .select({ id: projects.id })
          .from(projects)
          .where(which)
          .orderBy(projects.id)
          .for("no key update");
      await lock(eq(projects.id, projectId));
      const family = await lock(inFamily(projects.id, projectId));
      const { invite, ownerId } = await this.find(token, tx);
      const [me] = await tx.select().from(user).where(eq(user.id, userId));
      if (me!.email.toLowerCase() !== invite.email) {
        const text = `This invitation is for ${invite.email}. Sign in with that address.`;
        throw new AppError(403, "other_address", text);
      }
      // Anyone can sign up with an address that is not theirs. Without a mail server nobody can
      // confirm one, so there the link itself is the key.
      if (this.mail && !me!.emailVerified) {
        const text = "Confirm your email address first. Then open the invitation again.";
        throw new AppError(403, "confirm_email", text);
      }
      const { role } = invite;
      if (userId !== ownerId) {
        await tx
          .insert(projectMembers)
          .values({ projectId, userId, role })
          .onConflictDoUpdate({
            target: [projectMembers.projectId, projectMembers.userId],
            set: { role },
          });
      }
      await tx.delete(projectInvites).where(eq(projectInvites.id, invite.id));
      for (const { id } of family) await shareFiles(tx, id, ownerId, filesEverIn(id));
      await this.deps.events.accessChanged(userId, projectId, tx);
      return { projectId };
    });
  }

  async change(projectId: string, asker: Asker, userId: string, role: InvitedRole) {
    await this.hasPeople(projectId, asker.userId, "own");
    await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      const [member] = await tx
        .update(projectMembers)
        .set({ role })
        .where(isMember(projectId, userId))
        .returning();
      if (!member) throw notFound("Person");
      if (role === "viewer") await this.deps.jobs.markCancelled(projectId, userId, tx);
      await this.deps.events.accessChanged(userId, projectId, tx);
    });
    if (role === "viewer") await this.stopWork(projectId, userId);
  }

  /**
   * Ends a person's access at once: pages, live updates, keys, and work in progress. The owner can
   * remove anyone else, and people can leave. What they added to the project stays with it.
   */
  async remove(projectId: string, askerId: string, userId: string) {
    await this.hasPeople(projectId, askerId, askerId === userId ? "read" : "own");
    if (!(await this.takeOut(projectId, userId))) throw notFound("Person");
  }

  /** Takes a person out of every project of somebody else, also of one in the bin. */
  async leaveAll(userId: string) {
    const theirs = eq(projectMembers.userId, userId);
    for (const { projectId } of await this.db.select().from(projectMembers).where(theirs))
      await this.takeOut(projectId, userId);
  }

  /** Closes a person's projects to everyone else in them, whose work there stops. */
  async closeAll(ownerId: string, tx: Tx) {
    await this.dropInvites(ownerId, tx);
    await tx
      .update(projects)
      .set({ deletedAt: sql`coalesce(${projects.deletedAt}, now())` })
      .where(eq(projects.ownerId, ownerId));
    for (const { projectId, userId } of await this.membersOf(ownerId, tx)) {
      await this.deps.jobs.markCancelled(projectId, userId, tx);
      await this.deps.events.accessChanged(userId, projectId, tx);
    }
  }

  /** Stops what others still do in the projects of a person. */
  async stopOthers(ownerId: string) {
    for (const { projectId, userId } of await this.membersOf(ownerId))
      await this.stopWork(projectId, userId);
  }

  private membersOf(ownerId: string, tx: Database["db"] | Tx = this.db) {
    return tx
      .select({ projectId: projectMembers.projectId, userId: projectMembers.userId })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .where(eq(projects.ownerId, ownerId));
  }

  /** False when they are not in it. */
  private async takeOut(projectId: string, userId: string) {
    const owner = sql`(select p.owner_id from projects p where p.id = ${projectId})`;
    const wasHere = await this.db.transaction(async (tx) => {
      const [gone] = await tx.delete(projectMembers).where(isMember(projectId, userId)).returning();
      if (!gone) return false;
      await this.deps.jobs.markCancelled(projectId, userId, tx);
      // An import goes on for the owner, who gets the file.
      await tx
        .update(jobs)
        .set({ ownerId: owner })
        .where(
          and(
            inFamily(jobs.projectId, projectId),
            eq(jobs.ownerId, userId),
            ofKind("asset.ingest"),
            inArray(jobs.status, ["queued", "running"]),
          ),
        );
      await keepOwnUploads(tx, projectId, userId);
      await this.deps.events.accessChanged(userId, projectId, tx);
      return true;
    });
    if (!wasHere) return false;
    await this.stopWork(projectId, userId);
    // Apart from the above, which must not wait for a file that someone is working on.
    // If the server stops here, `assets.rehome` does it later.
    await this.db
      .update(assets)
      .set(HANDED_OVER)
      .where(and(inFamily(assets.projectId, projectId), eq(assets.ownerId, userId)));
    return true;
  }

  private async stopWork(projectId: string, userId: string) {
    // Runs first, or they would start the next step when one is cancelled.
    await this.deps.runs.cancelAll(userId, projectId);
    await this.deps.jobs.cancelIn(projectId, userId);
  }

  private async hasPeople(projectId: string, userId: string, right: Right) {
    const role = await this.right(projectId, userId, right);
    const [project] = await this.db
      .select({ seriesId: projects.seriesId })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project?.seriesId) return role;
    const text = "This is an episode. Its people are those of the project that its series is in.";
    throw new AppError(409, "is_episode", text);
  }

  private right(projectId: string, userId: string, right: Right) {
    return requireRight(this.db, userId, projectId, right);
  }
}
