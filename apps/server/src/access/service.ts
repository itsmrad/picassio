import { createHash, randomBytes } from "node:crypto";
import { newId } from "@picassio/core";
import { and, desc, eq, gte, inArray, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { type Database, lockOwner } from "../db/client.ts";
import { apiKeys, assets, jobs, runs, usage } from "../db/schema.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import type { Projects } from "../projects/service.ts";
import { type Asker, lockAsker } from "./asker.ts";
import { mayReadAsset } from "./project.ts";

/** `generate` may spend money. `export` renders and shares finished videos. */
export const Scope = z.enum(["read", "edit", "generate", "export"]);
export type Scope = z.infer<typeof Scope>;

/** What an API key may do. */
export interface Grant {
  userId: string;
  keyId: string;
  scopes: Set<Scope>;
  /** The only project the key can reach, or null for all of them. */
  projectId: string | null;
  expiresAt: Date | null;
}

export const NewKey = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((name) => !name.includes("\0"), "Use letters, numbers, and signs."),
  scopes: z.array(Scope).min(1),
  projectId: z.string().min(1).nullish(),
  expiresAt: z.iso.datetime({ offset: true }).nullish(),
  /** Most the key may spend in a calendar month (UTC). Without it, only the account's limits apply. */
  monthlyLimitUsd: z.number().min(0).max(100_000).multipleOf(0.01).nullish(),
});

const MAX_IDS = 5000;
const PREFIX = "pcs_live_";
const hash = (key: string) => createHash("sha256").update(key).digest("hex");

export const startOfMonth = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export class Access {
  private readonly database: Database;
  private readonly events: Events;
  private readonly projects: Projects;

  constructor(database: Database, events: Events, projects: Projects) {
    this.database = database;
    this.events = events;
    this.projects = projects;
  }

  private get db() {
    return this.database.db;
  }

  /** The answer holds the key itself. It is not stored, so this is the only time it can be seen. */
  async create(asker: Asker, input: z.infer<typeof NewKey>) {
    const { userId } = asker;
    if (input.projectId) await this.projects.get(input.projectId, userId);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt <= new Date()) {
      throw new AppError(400, "invalid", "Choose an expiry date in the future.");
    }
    const key = PREFIX + randomBytes(32).toString("base64url");
    const [row] = await this.db.transaction(async (tx) => {
      await lockAsker(tx, asker);
      return tx
        .insert(apiKeys)
        .values({
          id: newId("key"),
          ownerId: userId,
          name: input.name,
          hash: hash(key),
          last4: key.slice(-4),
          scopes: [...new Set(input.scopes)],
          projectId: input.projectId ?? null,
          monthlyLimitUsd: input.monthlyLimitUsd ?? null,
          expiresAt,
        })
        .returning();
    });
    return { ...shown(row!), spentUsd: 0, key };
  }

  async list(userId: string) {
    const rows = await this.db
      .select({
        key: apiKeys,
        spentUsd: sql<number>`coalesce(sum(${usage.costUsd}), 0)`.mapWith(Number),
      })
      .from(apiKeys)
      .leftJoin(usage, and(eq(usage.keyId, apiKeys.id), gte(usage.createdAt, startOfMonth())))
      .where(and(eq(apiKeys.ownerId, userId), isNull(apiKeys.revokedAt)))
      .groupBy(apiKeys.id)
      .orderBy(desc(apiKeys.createdAt));
    return rows.map(({ key, spentUsd }) => ({ ...shown(key), spentUsd }));
  }

  /** Ends the key at once, in every process: requests, open event streams, and further spending. */
  async revoke(keyId: string, userId: string) {
    if (!(await this.end(userId, eq(apiKeys.id, keyId)))) throw notFound("Key");
  }

  async revokeAll(userId: string) {
    await this.end(userId);
  }

  private async end(userId: string, which?: SQL) {
    const rows = await this.db.transaction(async (tx) => {
      // Waits for a key that is being made, see `lockAsker`.
      await lockOwner(tx, userId);
      return tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.ownerId, userId), isNull(apiKeys.revokedAt), which))
        .returning({ id: apiKeys.id });
    });
    for (const { id } of rows) {
      await this.events.publish({
        ownerId: userId,
        projectId: null,
        type: "key.revoked",
        data: { id },
      });
    }
    return rows.length;
  }

  /** For work that a key started, and that goes on without it. */
  async allows(keyId: string, scope: Scope, inAllProjects = false): Promise<boolean> {
    const [key] = await this.db
      .select({
        scopes: apiKeys.scopes,
        expiresAt: apiKeys.expiresAt,
        projectId: apiKeys.projectId,
      })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyId), isNull(apiKeys.revokedAt)));
    if (!key || (key.expiresAt && key.expiresAt <= new Date())) return false;
    if (inAllProjects && key.projectId) return false;
    return key.scopes.includes(scope);
  }

  /** Who a key belongs to and what it may do. Takes the key with or without "Bearer ". */
  async verify(bearer: string): Promise<Grant> {
    const [row] = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.hash, hash(bearer.replace(/^Bearer\s+/i, "").trim())));
    if (!row || row.revokedAt) {
      throw new AppError(401, "invalid_key", "This API key is not valid. Create one in Settings.");
    }
    if (row.expiresAt && row.expiresAt <= new Date()) {
      throw new AppError(401, "expired_key", "This API key has expired. Create one in Settings.");
    }
    const minuteAgo = new Date(Date.now() - 60_000);
    if (!row.lastUsedAt || row.lastUsedAt < minuteAgo) {
      await this.db
        .update(apiKeys)
        .set({ lastUsedAt: new Date() })
        .where(
          and(
            eq(apiKeys.id, row.id),
            or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, minuteAgo)),
          ),
        );
    }
    return {
      userId: row.ownerId,
      keyId: row.id,
      scopes: new Set(row.scopes),
      projectId: row.projectId,
      expiresAt: row.expiresAt,
    };
  }

  /**
   * For things other than projects, assets, jobs, and runs: given ids, returns those in the project.
   * The name is the start of the id, such as "run". Without an entry, keys limited to one
   * project cannot reach that kind of thing.
   */
  readonly kinds = new Map<string, (ids: string[], projectId: string) => Promise<string[]>>([
    ["prj", async (ids, projectId) => ids.filter((id) => id === projectId)],
    ["ast", (ids, projectId) => this.ids(assets, ids, eq(assets.projectId, projectId))],
    ["tsk", (ids, projectId) => this.ids(jobs, ids, eq(jobs.projectId, projectId))],
    ["run", (ids, projectId) => this.ids(runs, ids, eq(runs.projectId, projectId))],
  ]);

  private async ids(
    table: typeof assets | typeof jobs | typeof runs,
    ids: string[],
    where = sql`true`,
  ) {
    const rows = await this.db
      .select({ id: table.id })
      .from(table as typeof assets)
      .where(and(inArray(table.id, ids), where));
    return rows.map((r) => r.id);
  }

  /**
   * Refuses ids outside the one project a key is limited to. Library assets placed in the
   * project count as part of it when `alsoUsed` is set, which is meant for reading them.
   */
  async requireInProject(
    grant: Pick<Grant, "projectId" | "userId">,
    ids: Iterable<string>,
    options: { alsoUsed?: boolean } = {},
  ) {
    const { projectId } = grant;
    if (!projectId) return;
    const all = [...new Set(ids)];
    for (const kind of new Set(all.map(kindOf))) {
      const wanted = all.filter((id) => kindOf(id) === kind);
      const found = new Set(await this.kinds.get(kind)?.(wanted, projectId));
      if (kind === "ast" && options.alsoUsed) {
        const used = sql`exists (select 1 from projects p where p.id = ${projectId}
          and jsonb_exists(p.doc->'assets', ${assets.id})) and ${mayReadAsset(grant.userId)}`;
        for (const id of await this.ids(assets, wanted, used)) found.add(id);
      }
      if (wanted.some((id) => !found.has(id))) throw notFound("This");
    }
  }

  /** Ids of the known kinds anywhere in a request body, as values or as names of fields. */
  idsIn(body: unknown): Set<string> {
    const found = new Set<string>();
    const rest: unknown[] = [];
    // Numbers are left out here: a body can hold millions of them.
    const add = (value: unknown) => {
      if (typeof value === "string" || (value && typeof value === "object")) rest.push(value);
    };
    add(body);
    while (rest.length) {
      const value = rest.pop();
      if (typeof value === "string") {
        if (value.length <= 64 && this.kinds.has(kindOf(value.trim()))) found.add(value.trim());
      } else if (Array.isArray(value)) {
        value.forEach(add);
      } else {
        for (const [name, inner] of Object.entries(value as object)) {
          add(name);
          add(inner);
        }
      }
      if (found.size > MAX_IDS) {
        throw new AppError(413, "too_many_ids", `Name up to ${MAX_IDS} things in one request.`);
      }
    }
    return found;
  }
}

const kindOf = (id: string) => id.match(/^([a-z]+)_\w+$/)?.[1] ?? "";

function shown({ hash, ownerId, revokedAt, ...key }: typeof apiKeys.$inferSelect) {
  return key;
}
