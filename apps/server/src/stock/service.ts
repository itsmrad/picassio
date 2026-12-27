import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { AssetKind } from "@picassio/core";
import type { Ai } from "../ai/ai.ts";
import { ACCEPTED_TYPES, type Asset, type Assets } from "../assets/service.ts";
import type { Config } from "../env.ts";
import { AppError, notFound } from "../errors.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import { followPublic, publicFetch } from "../public-fetch.ts";
import {
  type Page,
  STOCK_SOURCES,
  type StockItem,
  type StockSource,
  stockSources,
} from "./sources.ts";

const DAY_MS = 24 * 3600_000;
const MOST_REMEMBERED = 500;

/** Free pictures, clips, and sounds made by others, kept with their author and licence. */
export class Stock {
  private readonly deps: { ai: Ai; assets: Assets; config: Config; jobs: Jobs };
  private readonly sources;
  // shortcut: every process remembers for itself. Move to the database when several share a key.
  private readonly remembered = new Map<string, { page: Page; until: number }>();
  /** For the files, which can be anywhere on the internet. */
  fetch: typeof fetch = publicFetch;

  constructor(deps: Stock["deps"]) {
    this.deps = deps;
    this.sources = stockSources(deps.config);
    deps.jobs.handle("asset.stock", (job) => this.runJob(job), {
      waits: true,
      stopped: (job) => this.jobStopped(job),
    });
  }

  /** Finds things to use. Without a `source`, asks the first one that this person can use. */
  async search(
    ownerId: string,
    input: { query: string; kind: AssetKind; source?: StockSource; page?: number },
  ): Promise<{ source: StockSource; items: StockItem[]; more: boolean }> {
    const { kind, page = 1 } = input;
    const query = input.query.trim();
    const { source, key } = await this.choose(ownerId, kind, input.source);
    const name = JSON.stringify([source, kind, page, query.toLowerCase()]);
    let found = this.remembered.get(name);
    if (!found || found.until < Date.now()) {
      const answer = await this.sources[source].search(key, query, kind, page);
      // Pixabay asks for this, and the others count every search.
      found = { page: answer, until: Date.now() + DAY_MS };
      this.remembered.delete(name);
      this.remembered.set(name, found);
      if (this.remembered.size > MOST_REMEMBERED) {
        this.remembered.delete(this.remembered.keys().next().value!);
      }
    }
    const items = found.page.items.map(({ fileUrl, mime, ...item }) => item);
    return { source, items, more: found.page.more };
  }

  /** Copies one of them into the person's files. It is there at once, as "processing". */
  async add(
    ownerId: string,
    input: { source: StockSource; kind: AssetKind; id: string; projectId?: string | null },
  ): Promise<Asset> {
    const { assets, jobs } = this.deps;
    const { source, key } = await this.choose(ownerId, input.kind, input.source);
    // Asked again, so that the address, author, and licence come from the source and not the browser.
    const item = await this.sources[source].get(key, input.id, input.kind);
    if (!item) throw notFound("Stock file");
    const { author, license, licenseUrl, sourceUrl } = item;
    const asset = await assets.create({
      ownerId,
      projectId: input.projectId,
      kind: item.kind,
      name: item.title.slice(0, 300),
      status: "processing",
      source: "stock",
      mime: item.mime,
      attribution: { author, license, licenseUrl, sourceUrl },
    });
    await jobs.enqueue({
      type: "asset.stock",
      ownerId,
      projectId: asset.projectId,
      payload: { assetId: asset.id, url: item.fileUrl },
      priority: 5,
    });
    return asset;
  }

  private async choose(ownerId: string, kind: AssetKind, wanted?: StockSource) {
    const order = wanted ? [wanted] : STOCK_SOURCES;
    for (const source of order) {
      const { kinds, provider } = this.sources[source];
      if (!kinds.includes(kind)) continue;
      if (!provider) return { source, key: "" };
      const found = await this.deps.ai.keys.find(ownerId, provider);
      if (found) return { source, key: found.key };
    }
    if (wanted && !this.sources[wanted].kinds.includes(kind)) {
      throw new AppError(422, "wrong_kind", "This source does not have that kind of file.");
    }
    throw new AppError(
      422,
      "no_key",
      "Add a free Pexels or Pixabay key in Settings to search there.",
    );
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const { assetId, url } = job.payload as { assetId: string; url: string };
    const { assets } = this.deps;
    const asset = await assets.get(assetId, job.ownerId);
    // Already on its way: this job was stopped just before it could say so.
    if (asset.status === "ready") return { assetId };
    if (asset.status === "failed")
      await assets.update(assetId, { status: "processing", error: null });
    progress(0.1, "Downloading");
    const path = assets.uploadPath(assetId);
    await mkdir(dirname(path), { recursive: true });
    try {
      const mime = await this.download(url, path, signal);
      const matches = ACCEPTED_TYPES.includes(mime) && mime.startsWith(asset.kind);
      if (/^(text|application\/(json|xml|xhtml)|image\/svg)/.test(mime)) {
        throw new AppError(502, "not_media", "This file is no longer there. Choose another one.");
      }
      const { size } = await stat(path);
      await assets.update(assetId, { sizeBytes: size, ...(matches && { mime }) });
    } catch (error) {
      if (error instanceof AppError) {
        const unsafe = error.code === "private_address";
        const message = "This file is at an address we do not open. Choose another one.";
        throw new PermanentError(unsafe ? message : error.message, { cause: error });
      }
      throw new Error("The file could not be downloaded. Try again.", { cause: error });
    }
    await assets.ingest(asset, path);
    return { assetId };
  }

  private async download(url: string, path: string, signal: AbortSignal): Promise<string> {
    const response = await followPublic(url, this.fetch, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(600_000)]),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      const { status } = response;
      if (status === 429 || status >= 500) throw new Error(`The file's host answered ${status}.`);
      throw new AppError(502, "gone", "This file is no longer there. Choose another one.");
    }
    let room = this.deps.config.MAX_UPLOAD_BYTES;
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream),
      new Transform({
        transform(chunk: Buffer, _, done) {
          room -= chunk.length;
          done(room < 0 ? new AppError(413, "too_large", "The file is too large.") : null, chunk);
        },
      }),
      createWriteStream(path),
    );
    return (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  }

  private async jobStopped(job: Job) {
    const { assetId } = job.payload as { assetId: string };
    const [asset] = await this.deps.assets.getMany([assetId], job.ownerId);
    if (asset?.status !== "processing") return;
    const error = job.status === "cancelled" ? "Cancelled." : job.error;
    await this.deps.assets.update(assetId, { status: "failed", error });
  }
}
