import type { Effect, Op, ProjectDoc, TranscriptWord } from "@picassio/core";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigserial,
  boolean,
  check,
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
import type { InvitedRole } from "../access/project.ts";
import type { Scope } from "../access/service.ts";
import type { Analysis } from "../style/analyse.ts";
import type { StyleReport } from "../style/apply.ts";
import type { Measures, StyleValues } from "../style/fields.ts";
import type { PictureLook } from "../style/grade.ts";
import type { Made } from "../style/made.ts";
import type { WebhookEvent } from "../webhooks/service.ts";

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
  /** From the moment they delete their account until the last file is gone. See access/accounts.ts. */
  deletedAt: time("deleted_at"),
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
    /**
     * The revision that `doc` is, when it lacks newer ones. Their effects complete it. Those may only
     * be of clips, because queries read the media and the canvas in `doc`. Always null in this
     * version: only once every server can read such a project may one write it.
     */
    docRevision: integer("doc_revision"),
    durationMs: integer("duration_ms").notNull().default(0),
    /** Asset whose thumbnail stands for the project. */
    coverAssetId: text("cover_asset_id"),
    /**
     * Only for an episode, which is a project of its own inside a series. It has the owner of the
     * project that the series is in, and that project's people. Never changes.
     */
    seriesId: text("series_id").references((): AnyPgColumn => series.id),
    /** Its place in the story, not when it comes out. Both start at 1, and stay taken in the bin. */
    season: integer("season"),
    episodeNo: integer("episode_no"),
    deletedAt: time("deleted_at"),
    createdAt,
    updatedAt,
  },
  (t) => [
    index("projects_owner").on(t.ownerId, t.updatedAt),
    index("projects_removed").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
    uniqueIndex("projects_episode").on(t.seriesId, t.season, t.episodeNo),
    check(
      "projects_episode_whole",
      sql`num_nonnulls(${t.seriesId}, ${t.season}, ${t.episodeNo}) in (0, 3)
        and ${t.season} > 0 and ${t.episodeNo} > 0`,
    ),
  ],
);

/**
 * Episodes that belong together, in one project. An episode is out of reach while the series or its
 * project is in the bin, although only that row says so: see `goneAt` in access/project.ts.
 */
export const series = pgTable(
  "series",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    deletedAt: time("deleted_at"),
    createdAt,
    updatedAt,
  },
  (t) => [index("series_project").on(t.projectId, t.createdAt)],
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
    /**
     * Whose edit it is, also when their agent made it. null counts as the owner's: it is from before
     * others could join, or its person deleted their account.
     */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** Edits that belong together, such as one agent turn, are undone together. */
    groupId: text("group_id"),
    /** Browser tab that made the change, so it can skip its own echo. */
    clientId: text("client_id"),
    /** Chosen by the browser, so that an edit sent again after a lost answer is saved once. */
    commitId: text("commit_id"),
    /** What was asked for. Kept for display; `effects` is what happened. */
    ops: jsonb("ops").$type<Op[]>().notNull(),
    effects: jsonb("effects").$type<Effect[]>().notNull(),
    /** For edits: true while the edit is undone. */
    undone: boolean("undone").notNull().default(false),
    /** For undo and redo: the edits they reversed or brought back. */
    targets: jsonb("targets").$type<number[]>(),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.revision] }),
    uniqueIndex("revisions_commit").on(t.projectId, t.commitId),
    index("revisions_user").on(t.userId),
  ],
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

/** Lets a person's own programs use their account. The key itself is never stored. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    ownerId,
    name: text("name").notNull(),
    /** SHA-256. A plain hash is enough, because keys are 32 random bytes. */
    hash: text("hash").notNull().unique(),
    last4: text("last4").notNull(),
    scopes: jsonb("scopes").$type<Scope[]>().notNull(),
    /** Deleting the project deletes the key, which must never widen to all projects. */
    projectId: text("project_id").references(() => projects.id, { onDelete: "cascade" }),
    monthlyLimitUsd: numeric("monthly_limit_usd", { precision: 14, scale: 2, mode: "number" }),
    expiresAt: time("expires_at"),
    lastUsedAt: time("last_used_at"),
    revokedAt: time("revoked_at"),
    createdAt,
  },
  (t) => [index("api_keys_owner").on(t.ownerId, t.createdAt)],
);

/** A person's own server that wants to hear when slow work has finished. */
export const webhooks = pgTable(
  "webhooks",
  {
    id: text("id").primaryKey(),
    ownerId,
    url: text("url").notNull(),
    events: jsonb("events").$type<WebhookEvent[]>().notNull(),
    paused: boolean("paused").notNull().default(false),
    lastSentAt: time("last_sent_at"),
    /** Why the last attempt failed, or null if it worked. */
    lastError: text("last_error"),
    createdAt,
  },
  (t) => [index("webhooks_owner").on(t.ownerId, t.createdAt)],
);

// Media ---------------------------------------------------------------------------------------

export type AssetStatus = "uploading" | "processing" | "ready" | "failed";
/**
 * `edited`: made from another asset, named in `generation.from`.
 * `reference`: a video to learn a style from. It never appears in the library or in a project.
 */
export type AssetSource = "upload" | "generated" | "stock" | "export" | "edited" | "reference";
/** Files derived from the original. Values are storage keys. */
export interface AssetFiles {
  original?: string;
  /** Small H.264 or AAC copy with frequent keyframes, for smooth scrubbing. */
  proxy?: string;
  /** Only until there is a `proxy`: the parts of it that are finished, see `Assets.partsPath`. */
  parts?: string;
  thumb?: string;
  /** Row of evenly spaced frames for the timeline, see `stripLayout`. */
  strip?: string;
  /** Waveform: one byte per bucket, see `PEAKS_PER_SECOND`. */
  peaks?: string;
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
    /** Of the original. null for older files until someone asks, see `Assets.contentHash`. */
    sha256: text("sha256"),
    transcript: jsonb("transcript").$type<{ language: string; words: TranscriptWord[] }>(),
    /** For generated media: what made it, so it can be repeated or varied. */
    generation: jsonb("generation").$type<Record<string, unknown>>(),
    /** For stock media: who made it and under which licence. */
    attribution: jsonb("attribution").$type<{
      /** Which item of which source. */
      source?: string;
      id?: string;
      title?: string;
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
    index("assets_unfinished").on(t.createdAt).where(sql`${t.status} = 'uploading'`),
  ],
);

// Working together ------------------------------------------------------------------------------

/**
 * People who work on somebody else's project. Its owner is `projects.ownerId`, and never here. Nor are
 * the people of an episode: they are those of the project its series is in.
 */
export const projectMembers = pgTable(
  "project_members",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<InvitedRole>().notNull(),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.userId] }),
    index("project_members_user").on(t.userId),
  ],
);

export const projectInvites = pgTable(
  "project_invites",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** In small letters. Only an account with this address can accept. */
    email: text("email").notNull(),
    role: text("role").$type<InvitedRole>().notNull(),
    /** SHA-256 of the secret in the link. */
    hash: text("hash").notNull().unique(),
    expiresAt: time("expires_at").notNull(),
    createdAt,
  },
  (t) => [uniqueIndex("project_invites_email").on(t.projectId, t.email)],
);

/**
 * Files from elsewhere in a person's library that they put into a shared project. This, and not
 * the document, lets the others read them: a document can name any id. See `shareFiles`.
 */
export const projectAssets = pgTable(
  "project_assets",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.assetId] }),
    index("project_assets_asset").on(t.assetId),
  ],
);

// Styles --------------------------------------------------------------------------------------

export const styles = pgTable(
  "styles",
  {
    id: text("id").primaryKey(),
    ownerId,
    name: text("name").notNull(),
    /** A built-in style it starts from. Everything measured or chosen wins over it. */
    preset: text("preset"),
    /** Combined from the examples. Made again whenever they change. */
    measured: jsonb("measured").$type<Measures>().notNull().default({}),
    /** Set or locked by the user. These always win over `measured`. */
    chosen: jsonb("chosen").$type<StyleValues>().notNull().default({}),
    createdAt,
    updatedAt,
  },
  (t) => [index("styles_owner").on(t.ownerId, t.updatedAt)],
);

export type ExampleStatus = "waiting" | "analysing" | "ready" | "failed";

/** A video a style was learned from. The video itself is deleted unless the user keeps it. */
export const styleExamples = pgTable(
  "style_examples",
  {
    id: text("id").primaryKey(),
    ownerId,
    styleId: text("style_id")
      .notNull()
      .references(() => styles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sourceUrl: text("source_url"),
    /** The uploaded file, until it is deleted. */
    assetId: text("asset_id").references(() => assets.id, { onDelete: "set null" }),
    keep: boolean("keep").notNull(),
    status: text("status").$type<ExampleStatus>().notNull(),
    error: text("error"),
    jobId: text("job_id"),
    /** SHA-256 of the file, so the same video is measured only once. */
    fileHash: text("file_hash"),
    analysis: jsonb("analysis").$type<Analysis>(),
    createdAt,
  },
  (t) => [
    index("style_examples_style").on(t.styleId, t.createdAt),
    index("style_examples_file").on(t.ownerId, t.fileHash),
    index("style_examples_asset").on(t.assetId),
  ],
);

/** The last time a style was applied to a project, to see later what the person changed by hand. */
export const styleUses = pgTable(
  "style_uses",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    styleId: text("style_id")
      .notNull()
      .references(() => styles.id, { onDelete: "cascade" }),
    ownerId,
    /** What the style said then. It may have changed since. */
    values: jsonb("values").$type<StyleValues>().notNull(),
    /** How each video and picture looked before, by asset. */
    looks: jsonb("looks").$type<Record<string, PictureLook>>().notNull(),
    /** What styles set on the project's clips so far, to tell it from what the person set. */
    made: jsonb("made").$type<Made>().notNull(),
    /** The job that applied it last, and what it said. */
    jobId: text("job_id").notNull(),
    report: jsonb("report").$type<StyleReport>().notNull(),
    updatedAt,
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.styleId] }),
    index("style_uses_style").on(t.styleId),
    index("style_uses_owner").on(t.ownerId),
  ],
);

/** A public link to one finished video, or to one style. Deleting the row ends access. */
export const shares = pgTable(
  "shares",
  {
    /** Random, and the only thing needed to watch, or to copy the style. */
    id: text("id").primaryKey(),
    ownerId,
    assetId: text("asset_id").references(() => assets.id, { onDelete: "cascade" }),
    styleId: text("style_id").references(() => styles.id, { onDelete: "cascade" }),
    /** Of the video. A style is shown under its own name. */
    title: text("title"),
    /** Whether whoever watches may leave a comment. */
    comments: boolean("comments").notNull().default(false),
    createdAt,
  },
  (t) => [
    uniqueIndex("shares_asset").on(t.assetId),
    uniqueIndex("shares_style").on(t.styleId),
    check("shares_one_thing", sql`num_nonnulls(${t.assetId}, ${t.styleId}) = 1`),
  ],
);

/**
 * What people who opened a public link said is wrong with it. While one waits for a decision, nobody
 * can open the link, see `share/reports.ts`. It outlives the video and the link.
 */
export const reports = pgTable(
  "reports",
  {
    id: text("id").primaryKey(),
    /** Whose video it is. */
    ownerId,
    /** The video, so that a new link to it stays hidden too. */
    assetId: text("asset_id").notNull(),
    shareId: text("share_id").notNull(),
    title: text("title").notNull(),
    reason: text("reason").notNull(),
    /** Null until the owner of the server has looked. */
    decision: text("decision").$type<"kept" | "removed">(),
    createdAt,
  },
  (t) => [index("reports_asset").on(t.assetId)],
);

/**
 * Everything that was sent to be made, and everything that was refused before that. For the owner of
 * the server, when somebody was imitated. It outlives the asset.
 */
export const generationRecords = pgTable(
  "generation_records",
  {
    /** The same as in `usage`, or its own when it was refused and cost nothing. */
    id: text("id").primaryKey(),
    ownerId,
    assetId: text("asset_id"),
    kind: text("kind").notNull(),
    model: text("model").notNull(),
    prompt: text("prompt").notNull(),
    lyrics: text("lyrics"),
    voice: text("voice"),
    /** SHA-256 of the originals it starts from. */
    givenSha256: jsonb("given_sha256").$type<string[]>().notNull().default([]),
    /** SHA-256 of the file that came back. */
    madeSha256: text("made_sha256"),
    /** What the provider calls this request. */
    requestId: text("request_id"),
    outcome: text("outcome").$type<"refused" | "sent" | "made" | "failed">().notNull(),
    /** Why it was refused, or failed. */
    reason: text("reason"),
    createdAt,
  },
  (t) => [
    index("generation_records_owner").on(t.ownerId, t.createdAt),
    index("generation_records_made").on(t.madeSha256),
  ],
);

/** What people say about a moment of a project. */
export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** The public link it came through. It goes when the link does. */
    shareId: text("share_id").references(() => shares.id, { onDelete: "cascade" }),
    /** What somebody without an account calls themselves. Null: the owner wrote it. */
    name: text("name"),
    atMs: integer("at_ms").notNull(),
    text: text("text").notNull(),
    done: boolean("done").notNull().default(false),
    /** Who wrote it. Null means the owner: from before others could, or their account is gone. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    createdAt,
  },
  (t) => [
    index("comments_project").on(t.projectId, t.atMs),
    index("comments_share").on(t.shareId),
    index("comments_user").on(t.userId),
  ],
);

// Films ---------------------------------------------------------------------------------------

/** One shot of a film as it is being written. */
export interface FilmShot {
  /** A short name, the same for every version of it. */
  id: string;
  /** What is said while it is seen. */
  line?: string;
  /** The file that says it. */
  voice?: string;
  /** How long it is, when nobody speaks and reading its line does not decide. */
  seconds?: number;
  /** What is in the picture: styles, elements, and a script. */
  page: string;
  /** Which version of it the model has looked at, and one small picture of that, a JPEG in base64. */
  seen?: string;
  picture?: string;
  /** Seconds for drawing one picture of that version. */
  draws?: number;
  /** Which version of it was put on the timeline last. Empty again when it is written anew. */
  placed?: string;
  effects?: FilmEffect[];
  /** The parts of the music that begin in it. */
  music?: FilmPhase[];
  /** The film ends with it, so it stays a moment longer. */
  closes?: boolean;
  /** Taken out of the film. Its clips are still to be removed, or it is done and only undo brings it back. */
  removed?: "wanted" | "done";
}

/** A moment of a shot: a word of its line, or its beginning. */
export interface FilmMoment {
  word?: string;
  /** Which one, if the word is said several times. */
  nth?: number;
  /** Seconds after that. */
  after?: number;
}

/** A sound that belongs to something that happens in a shot. */
export interface FilmEffect extends FilmMoment {
  name: string;
  /** Where in its file it is loudest. This moment meets the deed. */
  hitMs: number;
  /** Where it is on the timeline. It keeps this when it moves, and with it what a person changed. */
  clipId: string;
}

/** A part of the music, from a moment of a shot until the next part begins. */
export interface FilmPhase extends FilmMoment {
  /** What the story does here, such as "problem". */
  part: string;
  feeling: string;
  bpm: number;
  /** How much is playing, from 0, silence, to 10, everything. */
  fullness: number;
  /** Seconds of silence before it. */
  pause?: number;
  /** The words that its piece was found with, and the piece. None where it is silent. */
  find?: string;
  assetId?: string;
  /** Where it was put, how loud, and from when to when. */
  clipIds?: string[];
  gainDb?: number;
  fromMs?: number;
  toMs?: number;
}

/** Films whose shots are pages that a model writes. Here is the draft, and on the timeline the videos. */
export const films = pgTable(
  "films",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    shape: text("shape").$type<"9:16" | "16:9">().notNull(),
    /** What every shot begins with: the figures that come back, so that they look the same each time. */
    shared: text("shared").notNull().default(""),
    shots: jsonb("shots").$type<FilmShot[]>().notNull(),
    /** The shots have a new order that the timeline does not have yet. */
    moved: boolean("moved").notNull().default(false),
    createdAt,
    updatedAt,
  },
  (t) => [uniqueIndex("films_name").on(t.projectId, t.name)],
);

/**
 * One shot as it was filmed. Rows never change, so that undo, which brings back the video, also
 * brings back what it was made from.
 */
export const filmTakes = pgTable(
  "film_takes",
  {
    id: text("id").primaryKey(),
    filmId: text("film_id")
      .notNull()
      .references(() => films.id, { onDelete: "cascade" }),
    shotId: text("shot_id").notNull(),
    /** The video. It is there from the start, and gets ready like an upload. */
    assetId: text("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    made: jsonb("made")
      .$type<
        Pick<FilmShot, "line" | "voice" | "seconds" | "page" | "closes"> & {
          shape: "9:16" | "16:9";
          shared: string;
          /** In seconds, as the times of the words are. */
          duration: number;
          words: { text: string; from: number; to: number }[];
        }
      >()
      .notNull(),
    createdAt,
  },
  (t) => [
    index("film_takes_film").on(t.filmId, t.createdAt),
    index("film_takes_asset").on(t.assetId),
  ],
);

// Chat ----------------------------------------------------------------------------------------

export const chats = pgTable(
  "chats",
  {
    id: text("id").primaryKey(),
    ownerId,
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    createdAt,
    updatedAt,
  },
  (t) => [index("chats_project").on(t.projectId, t.updatedAt), index("chats_owner").on(t.ownerId)],
);

/** What the user pointed at when they wrote a message. */
export interface ChatContext {
  clipIds?: string[];
  assetIds?: string[];
  range?: { startMs: number; endMs: number };
  /** Where the playhead was, so that "here" means something. */
  playheadMs?: number;
  /** Files that the last answer waited for. The chat went on by itself, and no person wrote this. */
  finished?: string[];
  /** What the last answer left out of the plan. The chat went on by itself here too. */
  missing?: string;
  /** On an answer: the person stopped what came after it. The chat then goes on only when they say so. */
  stopped?: true;
  /**
   * The same, until the person has been told what became of the work: the files that were being made,
   * and the other jobs.
   */
  stopping?: { files: string[]; jobs: string[] };
}

export type ChatPart =
  | { type: "text"; text: string }
  | {
      type: "tool";
      id: string;
      name: string;
      title: string;
      status: "running" | "done" | "failed";
      /** What it did, or why it could not, as the model reads it. */
      summary?: string;
      /** What it did, in one line for people. */
      said?: string;
      /** What people should know until the answer ends. */
      note?: string;
      /** Why it failed, for people. */
      why?: string;
      offer?: ChatOffer;
      /** A picture or a clip that was made, for the person to see too. */
      file?: string;
    };

/** One line of what has to be made, and its usual price. */
export interface OfferItem {
  /** `other`: work on a file that is there, such as writing down what is said. */
  kind: "image" | "video" | "voice" | "music" | "sfx" | "other";
  count: number;
  what: string;
  usd: number;
  model: string;
}
/** Put word for word into every request for a picture or a clip, so that all look like one film. */
export interface Looks {
  style?: string;
  who: { name: string; looks: string }[];
}
export const PLAN_PARTS = ["voice", "captions", "music", "end card"] as const;
export type PlanPart = (typeof PLAN_PARTS)[number];
/** Work that waits for the user's yes to its price. */
export interface ChatOffer {
  /** `more`: work that stopped at its limit. */
  kind: "plan" | "more";
  lines: { label: string; text: string }[];
  items: OfferItem[];
  /** The parts that cost nothing. */
  free?: string;
  /** What cannot be made now, and what may go wrong. */
  notes: string[];
  looks?: Looks;
  /** What the finished video must have, besides pictures as long as the voice. */
  has?: PlanPart[];
  /** It had all of it once. What the person changes after that is not a fault. */
  complete?: boolean;
  usd: number;
  /** The number on the button. A yes makes it the limit. */
  upToUsd: number;
  /** The limit that a yes raises. */
  budgetId?: string;
  status: "open" | "agreed" | "declined";
}

/** Edits that wait for the user's yes. */
export interface ChatProposal {
  labels: string[];
  ops: Op[];
  baseRevision: number;
  status: "open" | "applied" | "dismissed";
}

export type ChatStatus = "queued" | "running" | "done" | "stopped" | "failed";

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    /** Orders messages, because two can be made in the same millisecond. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    parts: jsonb("parts").$type<ChatPart[]>().notNull().default([]),
    status: text("status").$type<ChatStatus>().notNull().default("done"),
    error: text("error"),
    /** Says what kind of problem it was, so that the chat can offer the fix. */
    errorCode: text("error_code"),
    context: jsonb("context").$type<ChatContext>(),
    /** For questions: the id their sender gave them, so that sending twice asks once. */
    sentId: text("sent_id"),
    /** For answers: the model, and whether edits are made or only proposed. */
    model: text("model"),
    mode: text("mode").$type<"apply" | "propose">(),
    jobId: text("job_id"),
    /** All edits of this answer carry this group, so they can be undone together. */
    groupId: text("group_id"),
    proposal: jsonb("proposal").$type<ChatProposal>(),
    /** Files for a plan that are still being made. When all are finished, the chat goes on by itself. */
    waitsFor: jsonb("waits_for").$type<string[]>(),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8, mode: "number" }),
    durationMs: integer("duration_ms"),
    createdAt,
  },
  (t) => [
    index("chat_messages_chat").on(t.chatId, t.seq),
    uniqueIndex("chat_messages_sent").on(t.chatId, t.sentId),
    // One answer at a time, whatever the browser does.
    uniqueIndex("chat_messages_busy").on(t.chatId).where(sql`${t.status} in ('queued', 'running')`),
    index("chat_messages_waiting").on(t.chatId).where(sql`${t.waitsFor} is not null`),
  ],
);

/**
 * What a person agreed to pay for one piece of work in a chat, over all its answers. Made and raised
 * only when they press the button that shows the sum, never by what a model writes.
 */
export const budgets = pgTable(
  "budgets",
  {
    id: text("id").primaryKey(),
    ownerId,
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    limitUsd: numeric("limit_usd", { precision: 14, scale: 8, mode: "number" }).notNull(),
    items: jsonb("items").$type<OfferItem[]>().notNull().default([]),
    createdAt,
  },
  (t) => [index("budgets_chat").on(t.chatId, t.createdAt), index("budgets_owner").on(t.ownerId)],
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
    /** API key that asked for it. Its limits apply while the job runs. */
    keyId: text("key_id"),
    /** Asked for on the computer that runs this server, so it may use a linked subscription. */
    askedHere: boolean("asked_here").notNull().default(false),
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
    index("jobs_sent").on(t.finishedAt).where(sql`${t.type} = 'webhook.send'`),
    index("jobs_snapshots")
      .on(t.finishedAt)
      .where(sql`${t.type} = 'export' and jsonb_exists(${t.payload}, 'snapshot')`),
    uniqueIndex("jobs_idempotency").on(t.ownerId, t.idempotencyKey),
  ],
);

/** Processes that run jobs, so that a web server can tell whether any is alive. */
export const workers = pgTable("workers", {
  id: text("id").primaryKey(),
  seenAt: time("seen_at").notNull(),
});

/** `review` waits for the person. `paused` stopped at a spending limit. Both can continue. */
export type RunStatus = "active" | "review" | "paused" | "succeeded" | "failed" | "cancelled";

/** One request to make a video. Its work is split into `runTasks`. */
export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    ownerId,
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    status: text("status").$type<RunStatus>().notNull().default("active"),
    /** Why it stopped, or what the person should do next. */
    message: text("message"),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    /** Script and scenes. The person can edit it between tasks, so it is not a task's output. */
    plan: jsonb("plan").$type<Record<string, unknown>>(),
    budgetUsd: numeric("budget_usd", { precision: 14, scale: 8, mode: "number" }).notNull(),
    maxParallel: integer("max_parallel").notNull(),
    /** API key that started or last continued it. New steps count against that key's limit. */
    keyId: text("key_id"),
    /** Steps whose results the person has not read yet, while the status is `review`. */
    reviewSteps: jsonb("review_steps").$type<string[]>().notNull().default([]),
    /** Asking twice with the same key returns the first run. */
    idempotencyKey: text("idempotency_key"),
    createdAt,
    updatedAt,
    finishedAt: time("finished_at"),
  },
  (t) => [
    index("runs_project").on(t.projectId, t.createdAt),
    uniqueIndex("runs_idempotency").on(t.ownerId, t.idempotencyKey),
  ],
);

/** `refused`: there was no money for it while others were running, so it starts again alone. */
export type RunTaskStatus = "pending" | "refused" | "started" | "succeeded" | "failed";

/** A step of a run. While `started`, its job in `jobs` does the work, retries, and crash recovery. */
export const runTasks = pgTable(
  "run_tasks",
  {
    runId: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    /** Names the step within its run, such as `scene:s07`. */
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    position: integer("position").notNull(),
    /** Keys of the tasks that must succeed first. */
    needs: jsonb("needs").$type<string[]>().notNull(),
    /** The task that added this one. Doing that one again removes this one. */
    spawnedBy: text("spawned_by"),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<RunTaskStatus>().notNull().default("pending"),
    output: jsonb("output").$type<Record<string, unknown>>(),
    error: text("error"),
    jobId: text("job_id"),
    startedAt: time("started_at"),
    finishedAt: time("finished_at"),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.key] }),
    index("run_tasks_job").on(t.jobId).where(sql`${t.status} = 'started'`),
  ],
);

/**
 * `reserved`: set aside, nothing sent yet. `sent`: the provider may charge from now on.
 * `unknown`: cut off after sending, so the most it could cost is counted.
 */
export type UsageStatus = "reserved" | "sent" | "spent" | "unknown";

/**
 * Money spent, or set aside, on AI providers. A call is written down with the most it can cost
 * before it is made, so that parallel calls cannot pass a limit together.
 */
export const usage = pgTable(
  "usage",
  {
    id: text("id").primaryKey(),
    /** null once the account is deleted: the server's own limit still counts what it spent. */
    ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Creative run, agent turn, or other unit with its own budget. */
    runId: text("run_id"),
    /** The sum a person agreed to in a chat, which counts instead of the limit of one message. */
    budgetId: text("budget_id"),
    /** The job that made the call. */
    jobId: text("job_id"),
    /** API key that spent it. */
    keyId: text("key_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    /** What it was for, such as "chat" or "scene". */
    purpose: text("purpose").notNull(),
    /** Whose key paid: the user's own, or the one this server was set up with. */
    paidBy: text("paid_by").$type<"user" | "platform">().notNull(),
    status: text("status").$type<UsageStatus>().notNull(),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8, mode: "number" }).notNull(),
    /** Tokens, seconds, characters, or whatever the provider charges for. */
    units: jsonb("units").$type<Record<string, number>>().notNull().default({}),
    durationMs: integer("duration_ms"),
    createdAt,
  },
  (t) => [
    index("usage_owner").on(t.ownerId, t.createdAt),
    // With the cost, so that adding it up does not read the table.
    index("usage_run").on(t.runId, t.costUsd),
    index("usage_budget").on(t.budgetId, t.costUsd).where(sql`${t.budgetId} is not null`),
    index("usage_project").on(t.projectId).where(sql`${t.projectId} is not null`),
    index("usage_open").on(t.jobId).where(sql`${t.status} in ('reserved', 'sent')`),
    index("usage_key").on(t.keyId, t.createdAt),
    index("usage_platform").on(t.provider, t.costUsd).where(sql`${t.paidBy} = 'platform'`),
  ],
);

/** Keys people saved for AI providers. Only `lastFour` is ever shown. */
export const providerKeys = pgTable(
  "provider_keys",
  {
    ownerId,
    provider: text("provider").notNull(),
    /** Encrypted, and only readable for this owner and provider. See ai/seal.ts. */
    sealedKey: text("sealed_key").notNull(),
    lastFour: text("last_four").notNull(),
    /** For a service of the user's own choice: where it is and what it offers. */
    baseUrl: text("base_url"),
    models: jsonb("models").$type<CustomModel[]>(),
    /** When the provider last accepted the key. */
    checkedAt: time("checked_at"),
    createdAt,
    updatedAt,
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.provider] })],
);
export interface CustomModel {
  name: string;
  contextTokens?: number;
  /** Dollars per million tokens. Missing: counted as free. */
  inputUsd?: number;
  outputUsd?: number;
}

export const aiSettings = pgTable("ai_settings", {
  // Its own column: `primaryKey()` on the shared one would change every table that uses it.
  ownerId: text("owner_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Language models to try, in this order, when the chosen one cannot answer. */
  fallbacks: jsonb("fallbacks").$type<string[]>().notNull().default([]),
});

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
  (t) => [
    index("events_owner").on(t.ownerId, t.id),
    index("events_project").on(t.projectId, t.id),
    index("events_created").on(t.createdAt),
  ],
);
