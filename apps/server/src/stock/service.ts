import { mkdir, open, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { type Image, loadImage } from "@napi-rs/canvas";
import type { AssetKind, Canvas } from "@picassio/core";
import type { Ai } from "../ai/ai.ts";
import { PROVIDERS } from "../ai/providers.ts";
import { ACCEPTED_TYPES, type Asset, type Assets } from "../assets/service.ts";
import { type Database, lockOwner } from "../db/client.ts";
import { saveTo } from "../download.ts";
import type { Config } from "../env.ts";
import { AppError, notFound, PlainError } from "../errors.ts";
import { type Job, type JobContext, type Jobs, PermanentError } from "../jobs/queue.ts";
import { followPublic, publicFetch } from "../public-fetch.ts";
import { isSamePicture, lookOver, type Seen, suits } from "./rank.ts";
import { ACROSS } from "./sheet.ts";
import {
  ourName,
  type Page,
  STOCK_SOURCES,
  type StockFile,
  type StockItem,
  type StockSource,
  stockSources,
} from "./sources.ts";

const DAY_MS = 24 * 3600_000;
const MINUTE_MS = 60_000;
const MOST_REMEMBERED = 500;
/** What one person may ask of a source in a day with a key that everybody shares. */
const SHARE = { search: 100, file: 100 };
/** Openverse answers ten searches a day in all when it does not know us. */
const SHARE_WITHOUT_ACCOUNT = { search: 5, file: 100 };
/** Commons has no limit for a day, and a script needs some forty searches. */
const COMMONS_SHARE = { search: 500, file: 200 };
/** Small copies that are looked at for each shot, to show the best `ACROSS` of them. */
const LOOKED_AT = 9;
/** Shots searched for at the same time. */
const AT_ONCE = 4;
/** Wikimedia asks for no more than two downloads at a time. */
const DOWNLOADS = 2;
const MOST_SMALL_BYTES = 3 * 1024 ** 2;
/** How the files we offer begin. */
const BEGINNINGS: Record<AssetKind, RegExp> = {
  image: /^(\xff\xd8\xff|\x89PNG|RIFF....WEBP)/s,
  audio: /^(ID3|\xff[\xe0-\xff]|RIFF....WAVE|OggS|fLaC)/s,
  video: /^(....ftyp|.E\xdf\xa3)/s,
};

export interface Wanted {
  /** What can be seen, in a few words. The first is the best, and the others are wider. */
  see: string[];
  kind: "image" | "video";
}
export interface Offer extends Seen {
  item: StockItem;
  picture: Image;
}
/** The best few for one shot. */
export interface Offers {
  offers: Offer[];
  /** Why there are none, when a source did not answer. */
  problem?: string;
}

/** Free pictures, clips, and sounds made by others, kept with their author and licence. */
export class Stock {
  private readonly deps: {
    ai: Ai;
    assets: Assets;
    config: Config;
    database: Database;
    jobs: Jobs;
  };
  private readonly sources;
  // shortcut: every process remembers for itself. Move to the database when several share a key.
  private readonly remembered = new Map<string, { page: Page; until: number }>();
  private asked = { day: "", byPerson: new Map<string, number>() };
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
    const { source, key, shared } = await this.choose(ownerId, kind, input.source);
    const found = await this.ask(ownerId, { source, key, shared }, input.query.trim(), kind, page);
    const items = found.items.map(({ fileUrl, mime, about, ...item }) => item);
    return { source, items, more: found.more };
  }

  private async ask(
    ownerId: string,
    { source, key, shared }: { source: StockSource; key: string; shared: boolean },
    query: string,
    kind: AssetKind,
    page: number,
  ): Promise<Page> {
    const name = JSON.stringify([source, kind, page, query.toLowerCase()]);
    let found = this.remembered.get(name);
    if (!found || found.until < Date.now()) {
      if (shared) this.count(ownerId, source, "search");
      const answer = await this.sources[source].search(key, query, kind, page);
      // Pixabay asks for this, and the others count every search.
      found = { page: answer, until: Date.now() + (answer.isPart ? MINUTE_MS : DAY_MS) };
      this.remembered.delete(name);
      this.remembered.set(name, found);
      if (this.remembered.size > MOST_REMEMBERED) {
        this.remembered.delete(this.remembered.keys().next().value!);
      }
    }
    return found.page;
  }

  /**
   * The best few pictures or clips for every shot of a script, with small copies to choose from by
   * eye. No picture is offered for two shots. `taken` holds those that the film has already, as
   * `source-id`. A shot that was not finished when `signal` ended is undefined.
   */
  async forShots(
    ownerId: string,
    shots: Wanted[],
    { frame, taken, signal }: { frame: Canvas; taken: Set<string>; signal: AbortSignal },
  ): Promise<(Offers | undefined)[]> {
    const found = Array<Offers | undefined>(shots.length).fill(undefined);
    let next = 0;
    const work = async () => {
      while (next < shots.length && !signal.aborted) {
        const at = next++;
        const all = await this.forShot(ownerId, shots[at]!, { frame, taken, signal });
        if (!signal.aborted) found[at] = all;
      }
    };
    const all = Promise.all(Array.from({ length: AT_ONCE }, work));
    // A source can ask us to wait for longer than there is time. What it then answers is remembered.
    const ended = new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await Promise.race([all, ended]);
    all.catch(() => {});
    // In the order of the script, so that the same question has the same answer.
    const shown: Offer[] = [];
    return found.map((all) => {
      if (!all) return undefined;
      const offers: Offer[] = [];
      for (const offer of all.offers) {
        const isShown = shown.some(
          (other) =>
            nameOf(other.item) === nameOf(offer.item) || isSamePicture(other.print, offer.print),
        );
        if (isShown || offers.length === ACROSS) continue;
        offers.push(offer);
        shown.push(offer);
      }
      return { ...all, offers };
    });
  }

  private async forShot(
    ownerId: string,
    { see, kind }: Wanted,
    { frame, taken, signal }: { frame: Canvas; taken: Set<string>; signal: AbortSignal },
  ): Promise<Offers> {
    const sources = await this.usable(ownerId, kind);
    const fit = new Map<string, { item: StockItem; score: number }>();
    let problem: string | undefined;
    for (const [wider, query] of see.entries()) {
      if (fit.size >= ACROSS || signal.aborted) break;
      const pages = await Promise.all(
        sources.map((from) =>
          this.ask(ownerId, from, query.trim(), kind, 1).catch((error) => {
            if (!(error instanceof AppError)) throw error;
            problem = error.message;
            return { items: [] };
          }),
        ),
      );
      for (const { items } of pages) {
        items.forEach((item, place) => {
          const score = suits(item, { query, place, frame });
          const name = nameOf(item);
          if (score === undefined || !item.thumbUrl || taken.has(name) || fit.has(name)) return;
          fit.set(name, { item, score: score - wider });
        });
      }
    }
    const best = [...fit.values()].sort((a, b) => b.score - a.score).slice(0, LOOKED_AT);
    const offers = await Promise.all(
      best.map(async ({ item, score }) => {
        const picture = await this.small(item.thumbUrl!, signal);
        return picture && { item, picture, score, ...lookOver(picture, frame) };
      }),
    );
    return {
      offers: offers
        .filter((offer) => !!offer)
        .sort((a, b) => b.score + b.clear - (a.score + a.clear)),
      problem,
    };
  }

  /** Every source that this person can search now. */
  private async usable(ownerId: string, kind: AssetKind) {
    const { OPENVERSE_CLIENT_ID } = this.deps.config;
    // A script would use up its few searches at once.
    const all = STOCK_SOURCES.filter((source) => source !== "openverse" || OPENVERSE_CLIENT_ID);
    const chosen = await Promise.all(
      all.map((source) =>
        this.choose(ownerId, kind, source).catch((error) => {
          if (error instanceof AppError) return undefined;
          throw error;
        }),
      ),
    );
    return chosen.filter((source) => !!source);
  }

  private readonly lanes = Array<Promise<unknown>>(DOWNLOADS).fill(Promise.resolve());
  private lane = 0;

  /** A small copy, which its source has made itself. Undefined when it cannot be had. */
  private small(url: string, signal: AbortSignal): Promise<Image | undefined> {
    const lane = this.lane++ % DOWNLOADS;
    const picture = this.lanes[lane]!.then(async () => {
      if (signal.aborted) return undefined;
      const response = await followPublic(url, this.fetch, {
        headers: { "user-agent": ourName(this.deps.config) },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      });
      const isSmall = Number(response.headers.get("content-length") ?? 0) <= MOST_SMALL_BYTES;
      if (!response.ok || !isSmall) return void (await response.body?.cancel());
      return loadImage(Buffer.from(await response.arrayBuffer()));
    }).catch(() => undefined);
    this.lanes[lane] = picture;
    return picture;
  }

  /** Copies one of them into the person's files. It is there at once, as "processing". */
  async add(
    ownerId: string,
    input: { source: StockSource; kind: AssetKind; id: string; projectId?: string | null },
  ): Promise<Asset> {
    const { assets, database, jobs } = this.deps;
    const { source, key, shared } = await this.choose(ownerId, input.kind, input.source);
    // The address, author, and licence come from the source, and never from the browser.
    let item = this.seen(source, input.kind, input.id);
    if (!item) {
      if (shared) this.count(ownerId, source, "file");
      item = await this.sources[source].get(key, input.id, input.kind);
    }
    if (!item) throw notFound("Stock file");
    const { title, author, license, licenseUrl, sourceUrl } = item;
    const url = item.fileUrl;
    const values = {
      ownerId,
      projectId: input.projectId,
      kind: item.kind,
      name: title.slice(0, 300),
      status: "processing",
      source: "stock",
      mime: item.mime,
      attribution: { source, id: item.id, title, author, license, licenseUrl, sourceUrl },
    } as const;
    // Together, because an asset that is "processing" without a job would stay so for ever.
    return database.db.transaction(async (tx) => {
      const asset = await assets.create(values, tx);
      const { id: assetId, projectId } = asset;
      const payload = { assetId, url };
      await jobs.enqueue({ type: "asset.stock", ownerId, projectId, payload, priority: 5 }, tx);
      return asset;
    });
  }

  private seen(source: StockSource, kind: AssetKind, id: string): StockFile | undefined {
    for (const { page, until } of this.remembered.values()) {
      if (until < Date.now()) continue;
      const item = page.items.find((i) => i.id === id && i.kind === kind && i.source === source);
      if (item) return item;
    }
    return undefined;
  }

  /** So that one person cannot use up what a shared key gives everybody. */
  private count(ownerId: string, source: StockSource, what: "search" | "file") {
    const { config } = this.deps;
    const day = new Date().toISOString().slice(0, 10);
    // shortcut: every process counts for itself, like `remembered`.
    if (this.asked.day !== day) this.asked = { day, byPerson: new Map() };
    const { byPerson } = this.asked;
    const name = `${ownerId} ${source} ${what}`;
    const count = (byPerson.get(name) ?? 0) + 1;
    const unknown = source === "openverse" && !config.OPENVERSE_CLIENT_ID;
    const share = unknown ? SHARE_WITHOUT_ACCOUNT : source === "commons" ? COMMONS_SHARE : SHARE;
    if (count > share[what]) {
      const { provider } = this.sources[source];
      const own = provider
        ? `add your own free ${PROVIDERS[provider].label} key`
        : "add a free Pexels or Pixabay key";
      const message = `You have used your share of this source for today. Try again tomorrow, or ${own} in Settings.`;
      throw new AppError(429, "rate_limit", message);
    }
    byPerson.set(name, count);
  }

  private async choose(ownerId: string, kind: AssetKind, wanted?: StockSource) {
    const order = wanted ? [wanted] : STOCK_SOURCES;
    for (const source of order) {
      const { kinds, provider } = this.sources[source];
      if (!kinds.includes(kind)) continue;
      if (!provider) return { source, key: "", shared: true };
      const found = await this.deps.ai.keys.find(ownerId, provider);
      if (found) return { source, key: found.key, shared: found.paidBy === "platform" };
    }
    // Every kind has a source without a key, so only one that was asked for by name comes here.
    const { kinds, provider } = this.sources[wanted!];
    if (!kinds.includes(kind) || !provider) {
      throw new AppError(422, "wrong_kind", "This source does not have that kind of file.");
    }
    const { label } = PROVIDERS[provider];
    throw new AppError(422, "no_key", `Add a free ${label} key in Settings to search there.`);
  }

  private async runJob({ job, signal, progress }: JobContext) {
    const { assetId, url } = job.payload as { assetId: string; url: string };
    const { assets, database, jobs } = this.deps;
    // Already on its way: this job was stopped just before it could say so. An import that goes on
    // reads the file, so it must stay as it is. Asked first, because that import may end meanwhile.
    const { ownerId } = job;
    if (await jobs.unfinished({ type: "asset.ingest", ownerId, payload: { assetId } }))
      return { assetId };
    const asset = await assets.get(assetId, ownerId);
    if (asset.status === "ready") return { assetId };
    if (asset.status === "failed")
      await assets.update(assetId, { status: "processing", error: null });
    progress(0.1, "Downloading");
    const path = assets.uploadPath(assetId);
    await mkdir(dirname(path), { recursive: true });
    // An earlier try may have stored this very file, and writing would change the stored one too.
    await rm(path, { force: true });
    try {
      const mime = await this.download(url, path, signal);
      const matches = ACCEPTED_TYPES.includes(mime) && mime.startsWith(asset.kind);
      if (!BEGINNINGS[asset.kind].test(await beginning(path))) {
        throw new AppError(
          502,
          "not_media",
          "This file is not what it should be. Choose another one.",
        );
      }
      const { size } = await stat(path);
      await database.db.transaction(async (tx) => {
        // Several files that arrive together must not all see the same free room.
        await lockOwner(tx, job.ownerId);
        // An earlier try may have counted this file already.
        await assets.checkRoom(job.ownerId, size - asset.sizeBytes, tx);
        await assets.update(assetId, { sizeBytes: size, ...(matches && { mime }) }, tx);
      });
    } catch (error) {
      await rm(path, { force: true });
      if (error instanceof AppError) {
        const unsafe = error.code === "private_address";
        const message = "This file is at an address we do not open. Choose another one.";
        throw new PermanentError(unsafe ? message : error.message, { cause: error });
      }
      throw error;
    }
    await assets.ingest(asset, path);
    return { assetId };
  }

  private async download(url: string, path: string, stop: AbortSignal): Promise<string> {
    const signal = AbortSignal.any([stop, AbortSignal.timeout(600_000)]);
    const headers = { "user-agent": ourName(this.deps.config) };
    const response = await followPublic(url, this.fetch, { headers, signal }).catch((cause) => {
      if (cause instanceof AppError) throw cause;
      throw new PlainError("The file could not be downloaded. Try again.", { cause });
    });
    if (!response.ok) {
      await response.body?.cancel();
      const { status } = response;
      if (status === 429 || status >= 500) {
        throw new PlainError("The website with this file is busy. Try again.");
      }
      throw new AppError(502, "gone", "This file is no longer there. Choose another one.");
    }
    await saveTo(path, response, { most: this.deps.config.MAX_UPLOAD_BYTES, signal });
    return (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  }

  private async jobStopped(job: Job) {
    const { assetId } = job.payload as { assetId: string };
    const asset = await this.deps.assets.forCleanUp(assetId);
    if (asset?.status !== "processing") return;
    const error = job.status === "cancelled" ? "Cancelled." : job.error;
    await this.deps.assets.update(assetId, { status: "failed", error });
  }
}

/** How a file of a source is named where all sources are together. */
export const nameOf = ({ source, id }: { source: string; id: string }) => `${source}-${id}`;

async function beginning(path: string): Promise<string> {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(12), 0, 12, 0);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await file.close();
  }
}
