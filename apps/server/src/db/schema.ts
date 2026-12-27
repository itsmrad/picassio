import type { Op, Patch, ProjectDoc } from "@picassio/core";
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = time("created_at").notNull().defaultNow();
const updatedAt = time("updated_at")
  .notNull()
  .defaultNow()
  .$onUpdate(() => new Date());

// Better Auth owns the shape of these four tables. -------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt,
  updatedAt,
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: time("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt,
    updatedAt,
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: time("access_token_expires_at"),
    refreshTokenExpiresAt: time("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt,
    updatedAt,
  },
  (t) => [index("account_user").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: time("expires_at").notNull(),
    createdAt,
    updatedAt,
  },
  (t) => [index("verification_identifier").on(t.identifier)],
);

// Projects ------------------------------------------------------------------------------------

const ownerId = text("owner_id")
  .notNull()
  .references(() => user.id, { onDelete: "cascade" });

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    ownerId,
    name: text("name").notNull(),
    doc: jsonb("doc").$type<ProjectDoc>().notNull(),
    revision: integer("revision").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    /** Asset whose thumbnail stands for the project. */
    coverAssetId: text("cover_asset_id"),
    deletedAt: time("deleted_at"),
    createdAt,
    updatedAt,
  },
  (t) => [index("projects_owner").on(t.ownerId, t.updatedAt)],
);

export type RevisionAuthor = "user" | "agent" | "system";

/** Every accepted change. Undo and redo add rows too, so the history is never rewritten. */
export const revisions = pgTable(
  "revisions",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    kind: text("kind").$type<"edit" | "undo" | "redo">().notNull(),
    author: text("author").$type<RevisionAuthor>().notNull(),
    label: text("label").notNull(),
    /** Edits that belong together, such as one agent turn, are undone together. */
    groupId: text("group_id"),
    /** Browser tab that made the change, so it can skip its own echo. */
    clientId: text("client_id"),
    ops: jsonb("ops").$type<Op[]>().notNull(),
    patches: jsonb("patches").$type<Patch[]>().notNull(),
    inverse: jsonb("inverse").$type<Patch[]>().notNull(),
    /** For edits: true while the edit is undone. */
    undone: boolean("undone").notNull().default(false),
    /** For undo and redo: the edits they reversed or brought back. */
    targets: jsonb("targets").$type<number[]>(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.projectId, t.revision] })],
);

/** Full copies of a project at a point in time: named by the user, or taken before agent turns. */
export const versions = pgTable(
  "versions",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    name: text("name").notNull(),
    auto: boolean("auto").notNull(),
    doc: jsonb("doc").$type<ProjectDoc>().notNull(),
    createdAt,
  },
  (t) => [index("versions_project").on(t.projectId, t.createdAt)],
);

// Media ---------------------------------------------------------------------------------------

export type AssetStatus = "uploading" | "processing" | "ready" | "failed";
export type AssetSource = "upload" | "generated" | "stock" | "export";
/** Files derived from the original. Values are storage keys. */
export interface AssetFiles {
  original?: string;
  /** Small H.264 or AAC copy with frequent keyframes, for smooth scrubbing. */
  proxy?: string;
  thumb?: string;
  /** Row of evenly spaced frames for the timeline. */
  strip?: string;
  /** Waveform: one byte per bucket, see media/peaks. */
  peaks?: string;
}
export interface TranscriptWord {
  text: string;
  startMs: number;
  endMs: number;
}

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey(),
    ownerId,
    /** Project it was added in. The library shows assets from every project. */
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: text("kind").$type<"video" | "image" | "audio">().notNull(),
    name: text("name").notNull(),
    status: text("status").$type<AssetStatus>().notNull(),
    error: text("error"),
    source: text("source").$type<AssetSource>().notNull(),
    mime: text("mime").notNull(),
    sizeBytes: numeric("size_bytes", { mode: "number" }).notNull().default(0),
    durationMs: integer("duration_ms"),
    width: integer("width"),
    height: integer("height"),
    fps: real("fps"),
    hasAudio: boolean("has_audio").notNull().default(false),
    files: jsonb("files").$type<AssetFiles>().notNull().default({}),
    transcript: jsonb("transcript").$type<{ language: string; words: TranscriptWord[] }>(),
    /** For generated media: what made it, so it can be repeated or varied. */
    generation: jsonb("generation").$type<Record<string, unknown>>(),
    /** For stock media: who made it and under which licence. */
    attribution: jsonb("attribution").$type<{
      author?: string;
      license: string;
      licenseUrl?: string;
      sourceUrl: string;
    }>(),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    deletedAt: time("deleted_at"),
    createdAt,
  },
  (t) => [
    index("assets_owner").on(t.ownerId, t.createdAt),
    index("assets_project").on(t.projectId, t.createdAt),
  ],
);

// Background work -----------------------------------------------------------------------------

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    ownerId,
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    /** Higher runs first. */
    priority: integer("priority").notNull().default(0),
    progress: real("progress").notNull().default(0),
    message: text("message"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runAt: time("run_at").notNull().defaultNow(),
    /** A running job whose lease has passed belonged to a worker that died. */
    leaseUntil: time("lease_until"),
    workerId: text("worker_id"),
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    /** Enqueueing the same key twice returns the first job. */
    idempotencyKey: text("idempotency_key"),
    createdAt,
    startedAt: time("started_at"),
    finishedAt: time("finished_at"),
  },
  (t) => [
    index("jobs_ready").on(t.priority, t.runAt).where(sql`${t.status} in ('queued', 'running')`),
    index("jobs_project").on(t.projectId, t.createdAt),
    uniqueIndex("jobs_idempotency").on(t.ownerId, t.idempotencyKey),
  ],
);

/** What browsers are told. Kept for a day so a reconnecting browser can catch up. */
export const events = pgTable(
  "events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    ownerId,
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt,
  },
  (t) => [index("events_owner").on(t.ownerId, t.id)],
);
