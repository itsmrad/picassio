import type { AssetKind } from "@picassio/core";
import { callProvider } from "../ai/http.ts";
import type { ProviderId } from "../ai/providers.ts";
import type { Config } from "../env.ts";
import { AppError } from "../errors.ts";

export const STOCK_SOURCES = ["pexels", "pixabay", "openverse"] as const;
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
/** With the address and type of the full file. */
export type StockFile = StockItem & { fileUrl: string; mime: string };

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
}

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

const known = (items: (StockFile | undefined)[]) => items.filter((item) => item !== undefined);

export const stockSources = (config: Config): Record<StockSource, Source> => ({
  pexels,
  pixabay,
  openverse: openverse(config),
});
