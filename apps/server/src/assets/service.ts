import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type AssetKind, type AssetRef, findSound, newId, type Sound } from "@picassio/core";
import {
  and,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  goneAt,
  keepForOwner,
  may,
  mayReadAsset,
  placeToEdit,
  requireRight,
  rootOf,
} from "../access/project.ts";
import { type Database, type Db, lockOwner, type Tx } from "../db/client.ts";
import { olderThan, PAGE } from "../db/page.ts";
import { type AssetFiles, assets, jobs, projects, shares, styleExamples } from "../db/schema.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import type { Events } from "../events.ts";
import { type Jobs, ofKind } from "../jobs/queue.ts";
import { KEEP_REMOVED_DAYS, keptSince } from "../keep.ts";
import { shownAsset } from "../shown.ts";
import { COPIES, lookKeys, samePictureAs, type Transcript, wordsIn } from "../smart/stored.ts";
import type { Storage } from "../storage.ts";
import { plainName } from "../text.ts";
import { LINK_JOB } from "./from-link.ts";

export async function hashOf(content: Readable): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(content, hash);
  return hash.digest("hex");
}

export type Asset = typeof assets.$inferSelect;

const whole = getTableColumns(assets);
/** Says that there is a transcript, but leaves out its words: those of a long talk are half a megabyte. */
const withoutWords: typeof whole = Object.assign({}, whole, {
  transcript: sql`case when ${assets.transcript} is null then null
    else '{"language":"","words":[]}'::jsonb end`,
});

/** A library sound has one asset for each project it was added in, or for none. */
export const soundAssetId = (ownerId: string, soundId: string, projectId: string | null = null) =>
  `ast_${createHash("sha256").update(`${ownerId}/${projectId}/${soundId}`).digest("hex").slice(0, 24)}`;

/** Formats we accept. FFmpeg would open far more, including playlists that point elsewhere. */
const TYPES: Record<string, AssetKind> = {
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "video/x-matroska": "video",
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "image/gif": "image",
  "image/avif": "image",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/x-m4a": "audio",
  "audio/aac": "audio",
  "audio/wav": "audio",
  "audio/x-wav": "audio",
  "audio/ogg": "audio",
  "audio/flac": "audio",
  "audio/webm": "audio",
};
export const ACCEPTED_TYPES = Object.keys(TYPES);
export const MAX_PART_BYTES = 16 * 1024 * 1024;
const FILES: (keyof AssetFiles)[] = ["original", "proxy", "thumb", "strip", "peaks"];
/** Behind the name of files that took the place of a draft. */
export const BETTER = "-full";
/** All that an import can have stored. When it stops halfway, the row does not name them yet. */
const importedKeys = (assetId: string) =>
  [...FILES, "proxy.mp4", "proxy.webm", ...FILES.map((name) => `${name}${BETTER}`)]
    .concat(`proxy${BETTER}.mp4`)
    .map((name) => `assets/${assetId}/${name}`);
export const ABANDONED_MS = 3 * 24 * 3600_000;

export const SOUND_MIME = "audio/webm";
/** Where the storage keeps a sound of the library. */
export const soundFiles = ({ id }: Sound) => ({
  original: `library/${id}.webm`,
  proxy: `library/${id}.webm`,
  peaks: `library/${id}.peaks`,
});

export class Assets {
  private readonly database: Database;
  private readonly events: Events;
  private readonly jobs: Jobs;
  private readonly storage: Storage;
  private readonly config: Config;

  constructor(deps: {
    database: Database;
    events: Events;
    jobs: Jobs;
    storage: Storage;
    config: Config;
  }) {
    this.database = deps.database;
    this.events = deps.events;
    this.jobs = deps.jobs;
    this.storage = deps.storage;
    this.config = deps.config;
  }

  private get db() {
    return this.database.db;
  }

  /** What the editor and the project document need to know about an asset. */
  static ref(asset: Asset): AssetRef {
    const { id, kind, name, durationMs, width, height, hasAudio } = asset;
    return { id, kind, name, durationMs, width, height, hasAudio };
  }

  /** With a project: what was added in it, and what it uses from elsewhere. Else the person's own. */
  async list(
    ownerId: string,
    filter: { projectId?: string; kind?: AssetKind; search?: string; before?: string },
    { words = true } = {},
  ) {
    const pattern = filter.search && `%${filter.search.replace(/[\\%_]/g, "\\$&")}%`;
    const { projectId } = filter;
    // Read once for the whole list, because a project can be large.
    const inProject = sql`(select a.id from assets a where a.project_id = ${projectId}
      union select jsonb_object_keys(p.doc->'assets') from projects p where p.id = ${projectId})`;
    return this.db
      .select(words ? whole : withoutWords)
      .from(assets)
      .where(
        and(
          projectId
            ? and(may(ownerId, "read", projectId), sql`${assets.id} in ${inProject}`)
            : eq(assets.ownerId, ownerId),
          mayReadAsset(ownerId),
          isNull(assets.deletedAt),
          ne(assets.source, "reference"),
          filter.kind ? eq(assets.kind, filter.kind) : undefined,
          pattern ? ilike(assets.name, pattern) : undefined,
          await olderThan(this.db, assets, mayReadAsset(ownerId), filter.before),
        ),
      )
      .orderBy(desc(assets.createdAt), desc(assets.id))
      .limit(PAGE.assets);
  }

  async get(assetId: string, ownerId: string): Promise<Asset> {
    const asset = await this.getKept(assetId, ownerId);
    if (asset.deletedAt) throw notFound("Asset");
    return asset;
  }

  /** Also finds a deleted asset: clips that were made with it still play. */
  async getKept(assetId: string, ownerId: string, { words = true } = {}): Promise<Asset> {
    const [asset] = await this.getMany([assetId], ownerId, { words });
    if (!asset) throw notFound("Asset");
    return asset;
  }

  async getMany(assetIds: string[], ownerId: string, { words = true } = {}): Promise<Asset[]> {
    if (!assetIds.length) return [];
    return this.db
      .select(words ? whole : withoutWords)
      .from(assets)
      .where(and(inArray(assets.id, assetIds), mayReadAsset(ownerId)));
  }

  /** For the queue, which tidies up after a person who may have left the project meanwhile. */
  async forCleanUp(assetId: string): Promise<Asset | undefined> {
    const [asset] = await this.db.select().from(assets).where(eq(assets.id, assetId));
    return asset;
  }

  /** The asset, if this person may change the file itself, and not only use it in a project. */
  async getToEdit(assetId: string, ownerId: string): Promise<Asset> {
    const asset = await this.get(assetId, ownerId);
    await this.checkMayChange(asset, ownerId);
    return asset;
  }

  async checkMayChange(asset: Asset, ownerId: string) {
    if ((await this.placeToEdit(asset, ownerId)) !== asset.projectId) {
      const text = "This file is from another project of its owner. Only they can change it.";
      throw new AppError(403, "view_only", text);
    }
  }

  /** A public link shows a file to anyone, so only the owner of its project makes or ends one. */
  async checkMayPublish(asset: Asset, userId: string) {
    if (asset.projectId ? await this.ownsProjectOf(asset, userId) : asset.ownerId === userId)
      return;
    const text = "Only the owner of this project can make or end a public link. Ask them to do it.";
    throw new AppError(403, "owner_only", text);
  }

  private async ownsProjectOf({ projectId }: Asset, userId: string) {
    const its = and(eq(projects.id, projectId!), may(userId, "own", projects.id));
    return !!projectId && (await this.db.$count(projects, its)) > 0;
  }

  /** See `placeToEdit` in access/project.ts. */
  placeToEdit(asset: Asset, ownerId: string) {
    return placeToEdit(this.db, ownerId, asset);
  }

  async usedBytes(ownerId: string, tx: Db | Tx = this.db): Promise<number> {
    const [row] = await tx
      .select({ total: sql<number>`coalesce(sum(${assets.sizeBytes}), 0)`.mapWith(Number) })
      .from(assets)
      .where(eq(assets.ownerId, ownerId));
    return row!.total;
  }

  /** Refuses a file that would go over the person's storage limit. */
  async checkRoom(ownerId: string, sizeBytes: number, tx: Db | Tx = this.db) {
    const allowed = this.config.STORAGE_LIMIT_GB * 1024 ** 3;
    if (allowed && (await this.usedBytes(ownerId, tx)) + sizeBytes > allowed) {
      throw new AppError(
        413,
        "storage_full",
        `This file does not fit in your ${this.config.STORAGE_LIMIT_GB} GB. Remove media that no project uses. Its space is free again after ${KEEP_REMOVED_DAYS} days.`,
      );
    }
  }

  uploadPath = (assetId: string) => join(this.config.DATA_DIR, "uploads", assetId);
  /** The parts of a preview copy that is still being made. Here, because they are not kept. */
  partsPath = (assetId: string) => join(this.config.DATA_DIR, "parts", assetId);

  /** What an upload will be. Refuses types that we do not take, and files that are too large. */
  kindToUpload({ mime, sizeBytes }: { mime: string; sizeBytes: number }): AssetKind {
    const kind = Object.hasOwn(TYPES, mime) ? TYPES[mime] : undefined;
    if (!kind) {
      const text = `Files of type ${mime || "unknown"} are not supported.`;
      throw new AppError(422, "unsupported_type", text);
    }
    if (sizeBytes > this.config.MAX_UPLOAD_BYTES) {
      const limit = Math.floor(this.config.MAX_UPLOAD_BYTES / 1024 ** 3);
      throw new AppError(413, "too_large", `Files can be up to ${limit} GB.`);
    }
    return kind;
  }

  async startUpload(
    ownerId: string,
    input: {
      name: string;
      mime: string;
      sizeBytes: number;
      projectId?: string | null;
      reference?: boolean;
    },
  ): Promise<Asset> {
    const { reference, ...file } = input;
    const kind = this.kindToUpload(input);
    await mkdir(join(this.config.DATA_DIR, "uploads"), { recursive: true });
    const source = reference ? "reference" : "upload";
    const name = plainName(input.name);
    return this.createIfItFits({ ...file, name, ownerId, kind, status: "uploading", source });
  }

  /** Refuses a file for which the person has no space left. */
  async createIfItFits(values: Omit<typeof assets.$inferInsert, "id"> & { sizeBytes: number }) {
    return this.db.transaction(async (tx) => {
      await lockOwner(tx, values.ownerId);
      await this.checkRoom(values.ownerId, values.sizeBytes, tx);
      return this.create(values, tx);
    });
  }

  async create(
    values: Omit<typeof assets.$inferInsert, "id"> & { id?: string },
    tx?: Tx,
  ): Promise<Asset> {
    if (!tx) return this.db.transaction((tx) => this.create(values, tx));
    if (values.projectId) await requireRight(tx, values.ownerId, values.projectId, "edit");
    const [asset] = await tx
      .insert(assets)
      .values({ id: newId("ast"), ...values })
      .returning();
    await this.announce(asset!, tx);
    return asset!;
  }

  /**
   * Gives a project a sound from the library, ready to use. It takes none of the owner's storage,
   * and asking again returns the same asset.
   */
  async addSound(ownerId: string, soundId: string, projectId: string | null = null) {
    const sound = findSound(soundId);
    if (!sound) throw notFound("Sound");
    const { name, group, durationMs } = sound;
    if (projectId) await requireRight(this.db, ownerId, projectId, "edit");
    const [asset] = await this.db
      .insert(assets)
      .values({
        ...{ id: soundAssetId(ownerId, soundId, projectId), ownerId, projectId, name, durationMs },
        ...{ kind: "audio", status: "ready", source: "stock", mime: SOUND_MIME, hasAudio: true },
        files: soundFiles(sound),
        tags: [group],
      })
      .onConflictDoUpdate({ target: assets.id, set: { deletedAt: null } })
      .returning();
    await this.announce(asset!);
    return asset!;
  }

  // shortcut: parts pass through this server's disk, so the API and the media worker must share it.
  // Switch to presigned multipart uploads when they run on different machines.
  /** Bytes received so far. An interrupted upload continues from here. */
  async received(asset: Asset): Promise<number> {
    return stat(this.uploadPath(asset.id)).then(
      (s) => s.size,
      () => 0,
    );
  }

  /** A fingerprint of each part received, to tell whether a file chosen again is the same one. */
  async receivedHashes(asset: Asset) {
    const have = await this.received(asset);
    const hashes: string[] = [];
    for (let start = 0; start < have; start += MAX_PART_BYTES) {
      const end = Math.min(have, start + MAX_PART_BYTES) - 1;
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(this.uploadPath(asset.id), { start, end })) {
        hash.update(chunk);
      }
      hashes.push(hash.digest("hex"));
    }
    return { received: have, hashes };
  }

  /**
   * Appends one part. `offset` must be where the last one ended, so a repeated part is harmless.
   * `body` is no Node stream: one that breaks off before anybody reads it stops the whole server.
   */
  async appendPart(asset: Asset, offset: number, body: AsyncIterable<Uint8Array>): Promise<number> {
    if (asset.status !== "uploading")
      throw new AppError(409, "not_uploading", "This upload has already finished.");
    const have = await this.received(asset);
    if (offset > have) throw new AppError(409, "gap", `Expected offset ${have}.`);
    const path = this.uploadPath(asset.id);
    // Never emptied, because a repeated first part may arrive while later ones are being written.
    await (await open(path, "a")).close();
    let room = asset.sizeBytes - offset;
    await pipeline(
      body,
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          room -= chunk.length;
          if (room < 0)
            throw new AppError(413, "too_large", "More data arrived than the file's stated size.");
          yield chunk;
        }
      },
      createWriteStream(path, { flags: "r+", start: offset }),
    );
    return this.received(asset);
  }

  async finishUpload(asset: Asset): Promise<Asset> {
    if (asset.status !== "uploading") return asset;
    const have = await this.received(asset);
    if (have !== asset.sizeBytes) {
      throw new AppError(409, "incomplete", `Received ${have} of ${asset.sizeBytes} bytes.`);
    }
    // The style job reads references straight from the upload; they need no previews.
    const reference = asset.source === "reference";
    // Only one of two requests at once may start the work.
    const started = await this.db.transaction(async (tx) => {
      const [mine] = await tx
        .update(assets)
        .set({ status: reference ? "ready" : "processing" })
        .where(
          and(eq(assets.id, asset.id), eq(assets.status, "uploading"), isNull(assets.deletedAt)),
        )
        .returning();
      return reference || !mine ? mine : this.ingest(mine, this.uploadPath(asset.id), tx);
    });
    return started ?? this.get(asset.id, asset.ownerId);
  }

  /** Uploads nobody finished, videos no style learned from, and the space they hold. */
  async removeAbandoned() {
    const isOld = lt(assets.createdAt, new Date(Date.now() - ABANDONED_MS));
    // In one step, because an upload can be finished at this very moment.
    const old = await this.db
      .delete(assets)
      .where(and(eq(assets.status, "uploading"), isOld))
      .returning();
    for (const asset of old) {
      await rm(this.uploadPath(asset.id), { force: true });
      await this.announce({ ...asset, deletedAt: new Date() });
    }
    // The page was closed between the upload and the style. No list shows these to their owner.
    const learning = this.db
      .select({ id: styleExamples.id })
      .from(styleExamples)
      .where(eq(styleExamples.assetId, assets.id));
    const forgotten = await this.db
      .select()
      .from(assets)
      .where(and(eq(assets.source, "reference"), isOld, notExists(learning)));
    const problems: unknown[] = [];
    for (const asset of forgotten) {
      try {
        await this.discardReference(asset);
      } catch (error) {
        problems.push(error);
      }
    }
    if (problems.length) throw new AggregateError(problems, "Some style videos could not go yet.");
  }

  /**
   * Hands a local file to the media worker, which stores it and makes previews. In one transaction,
   * because an asset that is "processing" without a job would stay so for ever.
   */
  async ingest(asset: Asset, path: string, tx?: Tx): Promise<Asset> {
    if (!tx) return this.db.transaction((tx) => this.ingest(asset, path, tx));
    const processing = await this.update(asset.id, { status: "processing", error: null }, tx);
    await this.jobs.enqueue(
      {
        type: "asset.ingest",
        ownerId: processing.ownerId,
        projectId: processing.projectId,
        payload: { assetId: asset.id, path },
        priority: 10,
      },
      tx,
    );
    return processing;
  }

  async update(assetId: string, change: Partial<Asset>, db: Db | Tx = this.db): Promise<Asset> {
    const [asset] = await db.update(assets).set(change).where(eq(assets.id, assetId)).returning();
    if (!asset) throw notFound("Asset");
    await this.announce(asset, db);
    return asset;
  }

  /** Copies that an edit made say the same, so nobody has to pay for their words again. */
  async giveWordsToCopies({ id, ownerId, projectId }: Asset, transcript: Transcript) {
    // Somebody else's copy lies in a project that has the original too.
    const places = sql`(select ${projectId}::text
      union select g.project_id from project_assets g where g.asset_id = ${id})`;
    const wordless = and(
      sql`(${assets.ownerId} = ${ownerId} or ${assets.projectId} in ${places})`,
      eq(assets.source, "edited"),
      sql`${assets.generation}->>'from' = ${id}`,
      isNull(assets.transcript),
      isNull(assets.deletedAt),
    );
    for (const copy of await this.db.select().from(assets).where(wordless)) {
      const words = wordsIn(copy, transcript);
      const [given] = await this.db
        .update(assets)
        .set({ transcript: words })
        .where(and(eq(assets.id, copy.id), wordless))
        .returning();
      if (!given) continue;
      await this.announce(given);
      // A cut-out may be made from a copy with a cleaned voice.
      await this.giveWordsToCopies(given, words);
    }
  }

  /**
   * Hides the asset. Files stay, because projects and older versions may still use them. An upload
   * that never finished is in no project, so it goes at once. An editor deletes only their own files.
   */
  async remove(assetId: string, ownerId: string) {
    const asset = await this.getToEdit(assetId, ownerId);
    if (asset.ownerId !== ownerId && !(await this.ownsProjectOf(asset, ownerId))) {
      const text =
        "Only the person who added this file, or the owner of the project, can delete it.";
      throw new AppError(403, "not_yours", text);
    }
    // No project can use a reference, so nothing needs its files.
    if (asset.source === "reference") return this.discardReference(asset);
    // Deleting it would end the link too.
    if (await this.db.$count(shares, eq(shares.assetId, assetId))) {
      await this.checkMayPublish(asset, ownerId);
    }
    const [unfinished] = await this.db
      .delete(assets)
      .where(and(eq(assets.id, assetId), eq(assets.status, "uploading")))
      .returning();
    if (!unfinished) {
      await this.update(assetId, { deletedAt: new Date() });
      // Or its download or previews would go on to their end, and keep one of the person's places.
      const isItsOwn = sql`${jobs.payload} ->> 'assetId' = ${assetId}`;
      const kinds = or(eq(jobs.type, LINK_JOB), ofKind("asset.ingest"));
      await this.jobs.cancelAll(asset.ownerId, kinds, isItsOwn);
      return;
    }
    await rm(this.uploadPath(assetId), { force: true });
    await this.announce({ ...asset, deletedAt: new Date() });
  }

  /**
   * Hides copies that an edit made for a project, if no project uses them any more, not even after
   * an undo, and nobody can watch them through a link.
   */
  async removeUnusedCopies() {
    const isOldCopy = and(
      or(
        and(
          eq(assets.source, "edited"),
          or(
            ...Object.values(COPIES).map(
              (how) => sql`${assets.generation}->>'how' like ${`${how}%`}`,
            ),
          ),
        ),
        // A film of a scene that was changed and filmed again since.
        sql`${assets.generation}->'scene'->>'old' = 'true'`,
      ),
      isNull(assets.deletedAt),
      lt(assets.createdAt, new Date(Date.now() - ABANDONED_MS)),
      sql`not exists (select 1 from shares s where s.asset_id = ${assets.id})`,
    );
    await this.forEachOwner(isOldCopy, "Some unused copies could not go yet.", async (ownerId) => {
      const copies = await this.db
        .select({ id: assets.id, createdAt: assets.createdAt })
        .from(assets)
        .where(and(eq(assets.ownerId, ownerId), isOldCopy))
        .orderBy(assets.createdAt);
      if (!copies.length) return;
      const used = await this.usedBy(ownerId, { historySince: copies[0]!.createdAt });
      const unused = copies.map((copy) => copy.id).filter((id) => !used.has(id));
      if (!unused.length) return;
      const hidden = await this.db
        .update(assets)
        .set({ deletedAt: new Date() })
        .where(and(inArray(assets.id, unused), isOldCopy))
        .returning();
      for (const asset of hidden) await this.announce(asset);
    });
  }

  /** Deletes what an import stored before it was refused or stopped. */
  removeImported = (assetId: string) => this.storage.remove(importedKeys(assetId));

  /** Deletes an asset and its files at once, for one that no project can be using. */
  async erase(asset: Asset) {
    const { id } = asset;
    // What was seen in such a copy is stored with its original, which may have gone before the copy.
    const from = samePictureAs(asset);
    const last = from && !(await this.db.$count(assets, eq(assets.id, from)));
    const seen = lookKeys(last ? { id: from, durationMs: asset.durationMs } : asset);
    // Files first: while the row is there, they still count and can be deleted later.
    await rm(this.uploadPath(id), { force: true });
    await rm(this.partsPath(id), { recursive: true, force: true });
    await this.storage.remove([...Object.values(asset.files), ...importedKeys(id), ...seen]);
    await this.db.delete(assets).where(eq(assets.id, id));
    await this.announce({ ...asset, deletedAt: asset.deletedAt ?? new Date() });
  }

  /**
   * Gives files a home again that their person could not reach: from a project that is gone for
   * good, and from one that they are not in any more, if the server stopped while removing them.
   */
  async rehome() {
    const gone = await this.db
      .selectDistinct({ id: projects.id })
      .from(projects)
      .innerJoin(assets, eq(assets.projectId, projects.id))
      .where(and(ne(projects.ownerId, assets.ownerId), lt(goneAt(projects.id), keptSince())));
    for (const { id } of gone) {
      await this.db.transaction(async (tx) => {
        await keepForOwner(tx, id);
        const owner = sql`(select p.owner_id from projects p where p.id = ${id})`;
        await tx
          .update(assets)
          .set({ projectId: null })
          .where(and(eq(assets.projectId, id), ne(assets.ownerId, owner)));
      });
    }
    const stranded = sql`exists (select 1 from projects p where p.id = ${assets.projectId}
      and p.owner_id <> ${assets.ownerId} and not exists (select 1 from project_members m
        where m.project_id = ${rootOf(sql`p.id`)} and m.user_id = ${assets.ownerId}))`;
    await this.db.update(assets).set(HANDED_OVER).where(stranded);
  }

  /** Deletes media removed a while ago that no project or saved version uses. */
  async purge() {
    const removed = lt(assets.deletedAt, keptSince());
    let count = 0;
    await this.forEachOwner(removed, "Some removed media could not go yet.", async (ownerId) => {
      const old = await this.db
        .select(withoutWords)
        .from(assets)
        .where(and(eq(assets.ownerId, ownerId), removed));
      const used = await this.usedBy(ownerId);
      const problems: unknown[] = [];
      for (const asset of old) {
        if (used.has(asset.id)) continue;
        try {
          await this.erase(asset);
          count++;
        } catch (error) {
          problems.push(error);
        }
      }
      if (problems.length) throw new AggregateError(problems, "Some files could not go.");
    });
    return count;
  }

  /** One person at a time, so that somebody with a great deal of work holds up nobody else's files. */
  private async forEachOwner(
    which: SQL | undefined,
    failed: string,
    work: (ownerId: string) => Promise<void>,
  ) {
    const owners = await this.db.selectDistinct({ id: assets.ownerId }).from(assets).where(which);
    const problems: unknown[] = [];
    for (const { id } of owners) await work(id).catch((error) => problems.push(error));
    if (problems.length) throw new AggregateError(problems, failed);
  }

  /**
   * Every asset that a project uses which can be opened or restored, also only in a saved version:
   * a project of this person, or of anyone they share a project with that holds a file of theirs.
   * With `historySince`, also those that an undo can bring back, if they were added after that moment.
   * Reads each document once, because there can be thousands.
   */
  private async usedBy(ownerId: string, { historySince }: { historySince?: Date } = {}) {
    // An hour longer than people can restore a project, so that the two never meet.
    const since = new Date(keptSince().getTime() - 3600_000).toISOString();
    const holding = sql`(
      select a.project_id as id from assets a
        where a.owner_id = ${ownerId} and a.project_id is not null
      union select g.project_id from project_assets g join assets a on a.id = g.asset_id
        where a.owner_id = ${ownerId})`;
    // Whoever can open a project that holds a file may also use the file in projects of their own.
    // A union and not an "or", so that the index on the owner finds the projects.
    const people = sql`(
      select ${ownerId}::text
      union select o.owner_id from projects o where o.id in ${holding}
      union select m.user_id from project_members m where m.project_id in (
        select ${rootOf(sql`held.id`)} from ${holding} held))`;
    const kept = sql`p.owner_id in ${people}
      and coalesce(${goneAt(sql`p.id`)}, 'infinity') > ${since}`;
    const inHistory = sql`union
      select substr(e->>'target', 7) from projects p
        join revisions r on r.project_id = p.id, jsonb_array_elements(r.effects) e
      where ${kept} and r.created_at >= ${historySince?.toISOString()}
        and starts_with(e->>'target', 'asset:')`;
    const used = sql`(select jsonb_object_keys(p.doc->'assets') as id from projects p where ${kept}
      union
      select jsonb_object_keys(v.doc->'assets') from projects p
        join versions v on v.project_id = p.id
      where ${kept} ${historySince ? inHistory : sql``}) as used`;
    const rows = await this.db.select({ id: sql<string>`used.id` }).from(used);
    return new Set(rows.map((row) => row.id));
  }

  /** SHA-256 of the original, by which an imported project finds its media. */
  async contentHash(asset: Asset): Promise<string> {
    if (asset.sha256) return asset.sha256;
    // shortcut: a file stored before hashes were kept is read while the person waits, hash them all
    // in a job when there are many.
    const sha256 = await hashOf(this.storage.read(this.fileKey(asset, "original")));
    await this.db.update(assets).set({ sha256 }).where(eq(assets.id, asset.id));
    return sha256;
  }

  /** The owner's ready media with one of these contents, by SHA-256. */
  async findByContent(ownerId: string, wanted: { sha256: string; sizeBytes: number }[]) {
    const found = new Map<string, Asset[]>();
    if (!wanted.length) return found;
    const hashes = new Set(wanted.map((file) => file.sha256));
    const sizes = [...new Set(wanted.map((file) => file.sizeBytes))];
    const rows = await this.db
      .select()
      .from(assets)
      .where(
        and(
          eq(assets.ownerId, ownerId),
          mayReadAsset(ownerId),
          eq(assets.status, "ready"),
          ne(assets.source, "reference"),
          or(
            inArray(assets.sha256, [...hashes]),
            and(
              isNull(assets.sha256),
              ne(assets.source, "stock"),
              inArray(assets.sizeBytes, sizes),
            ),
          ),
        ),
      )
      // Media that was not removed comes first.
      .orderBy(sql`${assets.deletedAt} desc nulls first`, assets.createdAt);
    for (const asset of rows) {
      const { sha256, files } = asset;
      // One lost file must not stop the search for others.
      if (!sha256 && !(files.original && (await this.storage.size(files.original)))) continue;
      const hash = await this.contentHash(asset);
      if (hashes.has(hash)) found.set(hash, [...(found.get(hash) ?? []), asset]);
    }
    return found;
  }

  /** Deletes a reference and its files for good. */
  async discardReference(asset: Asset) {
    if (asset.source !== "reference") throw new Error("Only references can be discarded.");
    await rm(this.uploadPath(asset.id), { force: true });
    // Stored under this name before the row says so, and the server can stop in between.
    await this.storage.remove([...Object.values(asset.files), `assets/${asset.id}/original`]);
    await this.db.delete(assets).where(eq(assets.id, asset.id));
  }

  fileKey(asset: Asset, file: keyof AssetFiles): string {
    const key = asset.files[file];
    if (!key) throw notFound("File");
    return key;
  }

  open(key: string, range?: { start: number; end: number }) {
    return this.storage.read(key, range);
  }

  private announce(asset: Asset, tx?: Db | Tx) {
    return this.events.publish(
      {
        ownerId: asset.ownerId,
        projectId: asset.projectId,
        type: "asset",
        // As its owner sees it. `routes/events.ts` leaves out what others may not see.
        data: { ...shownAsset(asset, asset.ownerId), deletedAt: asset.deletedAt },
      },
      tx,
    );
  }
}

/** The file goes to the owner of its project. Trying it again is not part of the old run any more. */
export const HANDED_OVER = {
  ownerId: sql`(select p.owner_id from projects p where p.id = ${assets.projectId})`,
  generation: sql`${assets.generation} #- '{context,runId}'`,
};
