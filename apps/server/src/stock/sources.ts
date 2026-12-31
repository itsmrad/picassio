import { setTimeout as sleep } from "node:timers/promises";
import type { AssetKind } from "@picassio/core";
import { callProvider } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";
import { sharedWords } from "./rank.ts";

/** Asked in this order. Openverse is last, because it answers few searches without an account. */
export const STOCK_SOURCES = ["pexels", "pixabay", "commons", "openverse"] as const;
export type StockSource = (typeof STOCK_SOURCES)[number];

/** Where the pictures and small copies in search results come from, for the page policy. */
export const STOCK_HOSTS = [
  "https://images.pexels.com",
  "https://videos.pexels.com",
  "https://pixabay.com",
  "https://cdn.pixabay.com",
  "https://api.openverse.org",
  // The sounds that Openverse lists.
  "https://cdn.freesound.org",
  "https://*.jamendo.com",
  "https://upload.wikimedia.org",
];

/** A picture, clip, or sound that others made and allow everyone to use and change. */
export interface StockItem {
  source: StockSource;
  id: string;
  kind: AssetKind;
  title: string;
  author?: string;
  license: string;
  licenseUrl?: string;
  /** Its page. Show it with the author wherever results are listed: every source asks for that. */
  sourceUrl: string;
  thumbUrl?: string;
  /** A small copy to watch or listen to before choosing. */
  previewUrl?: string;
  width?: number;
  height?: number;
  durationMs?: number;
}
/** With the address and type of the full file, and what else its source says about it. */
export type StockFile = StockItem & { fileUrl: string; mime: string; about?: string };

export interface Source {
  kinds: AssetKind[];
  /** Needs a key from `ProviderKeys`. */
  provider?: ProviderId;
  search(key: string, query: string, kind: AssetKind, page: number): Promise<Page>;
  get(key: string, id: string, kind: AssetKind): Promise<StockFile | undefined>;
}
export interface Page {
  items: StockFile[];
  more: boolean;
  /** The source was too busy to say all it has, so ask again soon. */
  isPart?: boolean;
}

/** Wikimedia answers twenty times as often when a program says how to reach its owner. */
export const ourName = ({ APP_URL, CONTACT }: Pick<Config, "APP_URL" | "CONTACT">) =>
  `Picassio/1.0 (${CONTACT ?? APP_URL})`;

const PER_PAGE = 20;
async function ask<T>(provider: ProviderId, url: string, key: string, inHeader = true): Promise<T> {
  const headers = new Headers(inHeader ? { authorization: key } : {});
  const response = await callProvider(provider, url, { headers, key, timeoutMs: 15_000 });
  return (await response.json()) as T;
}
const params = (values: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(values).map(([name, value]) => [name, String(value)]));

/** These addresses become links in the app, so nothing but the web is let through. */
const link = (address: unknown) => {
  const url = URL.parse(String(address));
  return url && /^https?:$/.test(url.protocol) ? url.href : undefined;
};

// Pexels ----------------------------------------------------------------------------------------

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  alt: string | null;
  photographer: string;
  src: { original: string; medium: string };
}
interface PexelsVideo {
  id: number;
  width: number;
  height: number;
  url: string;
  image: string;
  duration: number;
  user: { name: string };
  video_files: {
    file_type: string;
    width: number | null;
    height: number | null;
    link: string;
  }[];
}
const PEXELS = "https://api.pexels.com/v1";
const pexelsTerms = {
  source: "pexels" as const,
  license: "Pexels License",
  licenseUrl: "https://www.pexels.com/license/",
};

function pexelsPhoto(photo: PexelsPhoto): StockFile | undefined {
  const sourceUrl = link(photo.url);
  if (!sourceUrl) return undefined;
  return {
    ...pexelsTerms,
    id: String(photo.id),
    kind: "image",
    title: photo.alt || `Photo by ${photo.photographer}`,
    author: photo.photographer,
    sourceUrl,
    thumbUrl: photo.src.medium,
    width: photo.width,
    height: photo.height,
    fileUrl: photo.src.original,
    mime: "image/jpeg",
  };
}

function pexelsVideo(video: PexelsVideo): StockFile | undefined {
  const files = video.video_files
    .filter((file) => file.file_type === "video/mp4" && file.width && file.height)
    .map((file) => ({ url: file.link, short: Math.min(file.width!, file.height!) }))
    .sort((a, b) => a.short - b.short);
  // Full HD if there is one: larger files only make everything slower.
  const best = files.findLast((file) => file.short <= 1080) ?? files[0];
  const sourceUrl = link(video.url);
  if (!best || !sourceUrl) return undefined;
  return {
    ...pexelsTerms,
    id: String(video.id),
    kind: "video",
    title: `Clip by ${video.user.name}`,
    author: video.user.name,
    sourceUrl,
    thumbUrl: video.image,
    previewUrl: files[0]!.url,
    width: video.width,
    height: video.height,
    durationMs: video.duration * 1000,
    fileUrl: best.url,
    mime: "video/mp4",
  };
}

const pexels: Source = {
  kinds: ["image", "video"],
  provider: "pexels",
  async search(key, query, kind, page) {
    const path = kind === "video" ? "/videos/search" : "/search";
    const answer = await ask<{
      photos?: PexelsPhoto[];
      videos?: PexelsVideo[];
      next_page?: string;
    }>("pexels", `${PEXELS}${path}?${params({ query, page, per_page: PER_PAGE })}`, key);
    const items = [
      ...(answer.photos ?? []).map(pexelsPhoto),
      ...(answer.videos ?? []).map(pexelsVideo),
    ];
    return { items: known(items), more: !!answer.next_page };
  },
  async get(key, id, kind) {
    if (kind === "video") {
      return pexelsVideo(await ask("pexels", `${PEXELS}/videos/videos/${id}`, key));
    }
    return pexelsPhoto(await ask("pexels", `${PEXELS}/photos/${id}`, key));
  },
};

// Pixabay ---------------------------------------------------------------------------------------

interface PixabayHit {
  id: number;
  pageURL: string;
  tags: string;
  user: string;
  webformatURL?: string;
  largeImageURL?: string;
  /** Only for accounts with full access. */
  fullHDURL?: string;
  imageURL?: string;
  imageWidth?: number;
  imageHeight?: number;
  duration?: number;
  videos?: Record<
    "large" | "medium" | "small" | "tiny",
    { url: string; width: number; height: number; thumbnail: string }
  >;
}

function pixabayItem(hit: PixabayHit): StockFile | undefined {
  const sourceUrl = link(hit.pageURL);
  if (!sourceUrl) return undefined;
  const about = {
    source: "pixabay" as const,
    license: "Pixabay Content License",
    licenseUrl: "https://pixabay.com/service/license-summary/",
    id: String(hit.id),
    title: hit.tags || `By ${hit.user}`,
    author: hit.user,
    sourceUrl,
  };
  if (hit.videos) {
    // "medium" is Full HD. "large" is often 4K, or empty.
    const { medium, tiny } = hit.videos;
    return {
      ...about,
      kind: "video",
      thumbUrl: medium.thumbnail,
      previewUrl: tiny.url,
      width: medium.width,
      height: medium.height,
      durationMs: (hit.duration ?? 0) * 1000,
      fileUrl: medium.url,
      mime: "video/mp4",
    };
  }
  const fileUrl = hit.imageURL ?? hit.fullHDURL ?? hit.largeImageURL;
  if (!fileUrl) return undefined;
  return {
    ...about,
    kind: "image",
    thumbUrl: hit.webformatURL,
    width: hit.imageWidth,
    height: hit.imageHeight,
    fileUrl,
    mime: "image/jpeg",
  };
}

const pixabay: Source = {
  kinds: ["image", "video"],
  provider: "pixabay",
  async search(key, query, kind, page) {
    // They take no more than 100 characters.
    const found = await pixabayHits(key, kind, {
      q: query.slice(0, 100),
      page,
      per_page: PER_PAGE,
      safesearch: "true",
    });
    return {
      items: known(found.hits.map(pixabayItem)),
      more: page * PER_PAGE < found.totalHits,
    };
  },
  async get(key, id, kind) {
    const { hits } = await pixabayHits(key, kind, { id });
    return hits[0] && pixabayItem(hits[0]);
  },
};

function pixabayHits(key: string, kind: AssetKind, values: Record<string, string | number>) {
  // They accept the key only in the address, so it must never be shown or logged.
  const url = `https://pixabay.com/api/${kind === "video" ? "videos/" : ""}?${params({ key, ...values })}`;
  return ask<{ hits: PixabayHit[]; totalHits: number }>("pixabay", url, key, false);
}

// Openverse -------------------------------------------------------------------------------------

interface OpenverseItem {
  id: string;
  title: string | null;
  creator: string | null;
  license: string;
  license_version: string | null;
  license_url: string | null;
  foreign_landing_url: string | null;
  url: string | null;
  filetype: string | null;
  thumbnail: string | null;
  width?: number | null;
  height?: number | null;
  /** Milliseconds. */
  duration?: number | null;
}
/** Only what may be changed and sold. "by" asks for the author's name, which we keep. */
const FREE: Record<string, string> = { cc0: "CC0", pdm: "Public domain", by: "CC BY" };
const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
};

function openverseItem(item: OpenverseItem, kind: AssetKind): StockFile | undefined {
  const license = FREE[item.license];
  const sourceUrl = link(item.foreign_landing_url);
  const fileUrl = link(item.url);
  // We only download over https, and "by" is of no use without a name to give.
  if (!license || !sourceUrl || !fileUrl?.startsWith("https:")) return undefined;
  if (item.license === "by" && !item.creator) return undefined;
  const type = item.filetype ?? fileUrl.split(".").at(-1)!;
  const version = item.license === "pdm" || !item.license_version ? "" : ` ${item.license_version}`;
  return {
    source: "openverse",
    id: item.id,
    kind,
    title: item.title || "Untitled",
    author: item.creator ?? undefined,
    license: license + version,
    licenseUrl: link(item.license_url),
    sourceUrl,
    thumbUrl: link(item.thumbnail),
    previewUrl: kind === "audio" ? fileUrl : undefined,
    width: item.width ?? undefined,
    height: item.height ?? undefined,
    durationMs: item.duration ?? undefined,
    fileUrl,
    mime: MIME[type.toLowerCase()] ?? (kind === "audio" ? "audio/mpeg" : "image/jpeg"),
  };
}

function openverse(config: Config): Source {
  let pass: { token: string; until: number } | undefined;

  const call = async <T>(path: string, init: RequestInit = {}): Promise<T | undefined> => {
    let response: Response;
    try {
      response = await fetch(`https://api.openverse.org/v1/${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AppError(502, "unavailable", "Openverse did not answer. Try again.");
    }
    if (response.ok) return (await response.json()) as T;
    await response.body?.cancel();
    if (response.status === 404) return undefined;
    if (response.status === 429) {
      throw new AppError(
        429,
        "rate_limit",
        "Openverse takes no more searches for now. Try again tomorrow, or add a free Pexels or Pixabay key in Settings.",
      );
    }
    throw new AppError(502, "unavailable", "Openverse has a problem right now. Try again later.");
  };

  /** Without an account they answer ten searches a day. */
  const headers = async (): Promise<Record<string, string>> => {
    const { OPENVERSE_CLIENT_ID: id, OPENVERSE_CLIENT_SECRET: secret } = config;
    if (!id || !secret) return {};
    if (!pass || pass.until < Date.now()) {
      const body = params({
        grant_type: "client_credentials",
        client_id: id,
        client_secret: secret,
      });
      const answer = await call<{ access_token: string; expires_in: number }>(
        "auth_tokens/token/",
        { method: "POST", body },
      );
      pass = {
        token: answer!.access_token,
        until: Date.now() + (answer!.expires_in - 60) * 1000,
      };
    }
    return { authorization: `Bearer ${pass.token}` };
  };
  const place = (kind: AssetKind) => (kind === "audio" ? "audio" : "images");

  return {
    kinds: ["image", "audio"],
    async search(_key, query, kind, page) {
      const extension = kind === "audio" ? "mp3,wav,ogg,flac" : "jpg,png,webp";
      const license = Object.keys(FREE).join(",");
      const asked = params({ q: query, page, page_size: PER_PAGE, license, extension });
      const found = await call<{ results: OpenverseItem[]; page_count: number }>(
        `${place(kind)}/?${asked}`,
        { headers: await headers() },
      );
      return {
        items: known((found?.results ?? []).map((item) => openverseItem(item, kind))),
        more: page < (found?.page_count ?? 0),
      };
    },
    async get(_key, id, kind) {
      const item = await call<OpenverseItem>(`${place(kind)}/${id}/`, { headers: await headers() });
      return item && openverseItem(item, kind);
    },
  };
}

// Wikimedia Commons -----------------------------------------------------------------------------

interface CommonsPage {
  pageid?: number;
  title: string;
  /** Place in the results of a search. */
  index?: number;
  videoinfo?: {
    url: string;
    descriptionurl: string;
    thumburl?: string;
    mime: string;
    width: number;
    height: number;
    /** Seconds. */
    duration?: number;
    extmetadata?: Record<string, { value: unknown }>;
    derivatives?: { src: string; type: string; width: number; height: number }[];
  }[];
}
interface CommonsAnswer {
  error?: { code: string };
  continue?: { gsroffset?: number };
  query?: { pages?: CommonsPage[] };
}
interface Article {
  index: number;
  images?: { title: string }[];
}

/**
 * Free to change and sell. "Share alike" is left out, because the whole film would need that licence.
 * The numbers are how Wikimedia names them: CC0, CC BY 1.0 to 4.0, and public domain.
 */
const COMMONS_FREE = `haswbstatement:${[
  "P275=Q6938433",
  "P275=Q30942811",
  "P275=Q19125117",
  "P275=Q18810333",
  "P275=Q14947546",
  "P275=Q20007257",
  "P6216=Q19652",
].join("|")}`;
const COMMONS_LICENSE = /^(CC0|Public domain|CC BY \d\.\d)(?!.*\b(SA|NC|ND)\b)/i;
/** Categories of files that are free but of no use in a film. */
const COMMONS_UNFIT =
  /watermark|AI[- ]generated|with borders|collages|(poor|low) quality|\bnud(e|ity)\b|genital/i;
/** They make small copies only in some widths. These are three of them. */
const SMALL = 330;
const LARGE = 3840;
const ARTICLES = 4;
const MOST_NAMES = 50;
/** How long to leave the search alone after it said that it is too busy. */
const REST_MS = 30_000;
/** The least they ask to wait before the same question is asked again. */
const BUSY_MS = 5000;
/** When they ask to wait longer than this, somebody is told instead of kept waiting. */
const LONGEST_WAIT_MS = 30_000;
const noAnswer = () =>
  new AppError(502, "unavailable", "Wikimedia Commons did not answer. Try again in a minute.");

const plainText = (html: unknown) =>
  String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|nbsp|#0?39);/g, (_, name: string) => ENTITIES[name] ?? "'")
    .replace(/\s+/g, " ")
    .trim();
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };

function commonsItem(page: CommonsPage, kind: AssetKind): StockFile | undefined {
  const [info] = page.videoinfo ?? [];
  if (!page.pageid || !info) return undefined;
  const about = (name: string) => plainText(info.extmetadata?.[name]?.value);
  const license = about("LicenseShortName");
  const author = about("Attribution") || about("Artist");
  const sourceUrl = link(info.descriptionurl);
  if (!sourceUrl || !COMMONS_LICENSE.test(license) || COMMONS_UNFIT.test(about("Categories")))
    return undefined;
  // One page of a scanned book.
  if (/\(page \d+\)/i.test(page.title)) return undefined;
  // Such as a trademark, or a person who has not agreed to be in an ad.
  if (about("Restrictions")) return undefined;
  if (/^CC BY/i.test(license) && !author) return undefined;
  const item = {
    ...{ source: "commons" as const, id: String(page.pageid), kind, license, sourceUrl },
    title: page.title.replace(/^File:|\.\w+$/g, ""),
    about: `${about("Categories").replaceAll("|", ", ")} ${about("ImageDescription")}`.slice(
      0,
      2000,
    ),
    author: author.slice(0, 200) || undefined,
    licenseUrl: link(info.extmetadata?.LicenseUrl?.value),
    thumbUrl: link(info.thumburl),
  };
  if (kind === "video") {
    // Their own copies are in one format that we can read. The original can be in any.
    const copies = (info.derivatives ?? [])
      .filter(({ type, width }) => type.startsWith("video/webm") && width)
      .map((copy) => ({ ...copy, short: Math.min(copy.width, copy.height) }))
      .sort((a, b) => a.short - b.short);
    const best = copies.findLast(({ short }) => short <= 1080);
    if (!best || !info.duration) return undefined;
    return {
      ...{ ...item, width: best.width, height: best.height, mime: "video/webm" },
      durationMs: Math.round(info.duration * 1000),
      previewUrl: link(copies.find(({ short }) => short >= 240)?.src),
      fileUrl: best.src,
    };
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(info.mime)) return undefined;
  // Many originals are far larger than any film.
  const isHuge = info.width > LARGE && info.thumburl?.includes(`/${SMALL}px-`);
  const height = isHuge ? Math.round((info.height * LARGE) / info.width) : info.height;
  return {
    ...{ ...item, width: isHuge ? LARGE : info.width, height, mime: info.mime },
    fileUrl: isHuge ? info.thumburl!.replace(`/${SMALL}px-`, `/${LARGE}px-`) : info.url,
  };
}

/** Pictures and clips of nearly everything that has a name, without a key. */
function commons(config: Config): Source {
  let last: Promise<unknown> = Promise.resolve();
  let restUntil = 0;
  let waitUntil = 0;
  /** They ask for one request at a time. */
  const call = <T>(site: string, values: Record<string, string | number>): Promise<T> => {
    const next = last.then(async () => {
      const query = params({ action: "query", format: "json", formatversion: 2, ...values });
      for (const isLast of [false, true]) {
        const wait = waitUntil - Date.now();
        if (wait > LONGEST_WAIT_MS) break;
        if (wait > 0) await sleep(wait);
        const response = await fetch(`https://${site}/w/api.php?${query}`, {
          headers: { "user-agent": ourName(config) },
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        }).catch(() => undefined);
        if (response?.ok) return (await response.json()) as T;
        await response?.body?.cancel();
        if (response?.status !== 429 && response?.status !== 503) break;
        const asked = Number(response.headers.get("retry-after")) * 1000 || 0;
        waitUntil = Date.now() + Math.max(BUSY_MS, asked);
        if (isLast) break;
      }
      throw noAnswer();
    });
    last = next.catch(() => {});
    return next;
  };
  const about = {
    prop: "videoinfo",
    viprop: "url|size|mime|extmetadata|derivatives",
    viurlwidth: SMALL,
    viextmetadatafilter:
      "LicenseShortName|LicenseUrl|Artist|Attribution|Categories|ImageDescription|Restrictions",
  };
  const itemsOf = ({ query }: CommonsAnswer, kind: AssetKind) =>
    known((query?.pages ?? []).map((page) => commonsItem(page, kind)));

  /** Undefined when the search is too busy, which is often. */
  const files = async (query: string, kind: AssetKind, page: number): Promise<Page | undefined> => {
    if (Date.now() < restUntil) return undefined;
    const type = kind === "video" ? "video" : "bitmap";
    const answer = await call<CommonsAnswer>("commons.wikimedia.org", {
      ...{ generator: "search", gsrnamespace: 6, gsrlimit: PER_PAGE },
      gsroffset: (page - 1) * PER_PAGE,
      gsrsearch: `${plainWords(query)} filetype:${type} ${COMMONS_FREE}`,
      ...about,
    });
    if (answer.error) {
      restUntil = Date.now() + REST_MS;
      return undefined;
    }
    answer.query?.pages?.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return { items: itemsOf(answer, kind), more: !!answer.continue?.gsroffset };
  };

  /** What people chose to show in the articles about it. */
  const inArticles = async (query: string, kind: AssetKind): Promise<StockFile[]> => {
    const find = () =>
      call<{ error?: object; query?: { pages?: Article[] } }>("en.wikipedia.org", {
        ...{ generator: "search", gsrnamespace: 0, gsrlimit: ARTICLES },
        ...{ gsrsearch: plainWords(query), prop: "images", imlimit: "max" },
      });
    let found = await find();
    if (found.error) {
      await sleep(BUSY_MS);
      found = await find();
    }
    if (found.error) throw noAnswer();
    const ending = kind === "video" ? /\.(webm|ogv)$/i : /\.(jpe?g|png|webp)$/i;
    const articles = (found.query?.pages ?? []).sort((a, b) => a.index - b.index);
    const all = articles.flatMap(({ images = [] }) => images.map(({ title }) => title));
    // Their list is in the order of the alphabet, so the names say which ones to look at first.
    const names = [...new Set(all.filter((title) => ending.test(title)))]
      .map((name, place) => ({ name, place, score: sharedWords(query, name) }))
      .sort((a, b) => b.score - a.score || a.place - b.place)
      .map(({ name }) => name)
      .slice(0, MOST_NAMES);
    if (!names.length) return [];
    const titles = names.join("|");
    const answer = await call<CommonsAnswer>("commons.wikimedia.org", { titles, ...about });
    const place = (page: CommonsPage) => names.indexOf(page.title);
    answer.query?.pages?.sort((a, b) => place(a) - place(b));
    // An article also shows things that are only near its subject.
    return itemsOf(answer, kind).filter(
      ({ title, about }) => sharedWords(query, `${title} ${about}`) >= 0.5,
    );
  };

  return {
    kinds: ["image", "video"],
    async search(_key, query, kind, page) {
      const found = await files(query, kind, page);
      if (page > 1 || (found && found.items.length >= FEW)) return found ?? NOTHING;
      const more = await inArticles(query, kind);
      if (!found && !more.length) throw noAnswer();
      const ids = new Set(found?.items.map((item) => item.id));
      return {
        items: [...(found?.items ?? []), ...more.filter((item) => !ids.has(item.id))],
        more: found?.more ?? false,
        isPart: !found,
      };
    },
    async get(_key, id, kind) {
      const asked = { pageids: id, ...about };
      return itemsOf(await call<CommonsAnswer>("commons.wikimedia.org", asked), kind)[0];
    },
  };
}
/** With fewer than this, the articles are asked as well. */
const FEW = 8;
const NOTHING: Page = { items: [], more: false };

/** Without the signs that mean something to their search. */
const plainWords = (query: string) =>
  query
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/(^|\s)-+/g, " ")
    .trim();

const known = (items: (StockFile | undefined)[]) => items.filter((item) => item !== undefined);

export const stockSources = (config: Config): Record<StockSource, Source> => ({
  pexels,
  pixabay,
  commons: commons(config),
  openverse: openverse(config),
});
