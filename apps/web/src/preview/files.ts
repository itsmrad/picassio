import { type Asset, fileUrl, type Known, madeFile } from "../dock/assets.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { openFile, type Picture, type SourceFile, UnplayableError } from "./media.ts";
import { lacksPreview, type Stopped } from "./stopped.ts";

/** The files a project uses: opened when they are first needed, closed when there are too many. */

const MOST_FILES = 8;
/** About 200 MB of pictures. */
const MOST_PIXELS = 50_000_000;
/** Longest side of a picture in memory. Larger than any preview, smaller than most photos. */
const LONGEST = 2560;
/** Whatever was used this recently stays, however full it is. */
const RECENT_MS = 2000;
/** A file that did not open is not asked for again before this. */
const RETRY_MS = 3000;

interface Kind<T> {
  made(assetId: string): boolean;
  open(assetId: string): Promise<T>;
  size(value: T): number;
  most: number;
  close(value: T): void;
  busy(value: T): boolean;
}

class Shelf<T> {
  private readonly kind: Kind<T>;
  private readonly onProblem: (assetId: string, error: unknown) => void;
  /** Longest unused first. */
  private readonly open = new Map<string, { value: T; usedAt: number }>();
  private readonly opening = new Map<string, Promise<T>>();
  private closed = false;

  constructor(kind: Kind<T>, onProblem: (assetId: string, error: unknown) => void) {
    this.kind = kind;
    this.onProblem = onProblem;
  }

  get(assetId: string): T | null {
    const found = this.open.get(assetId);
    if (!found) return null;
    this.open.delete(assetId);
    this.open.set(assetId, { value: found.value, usedAt: performance.now() });
    return found.value;
  }

  /** `null` while the server is still making the file. */
  ready(assetId: string): Promise<T> | null {
    const open = this.get(assetId);
    if (open) return Promise.resolve(open);
    if (!this.kind.made(assetId)) return null;
    let opening = this.opening.get(assetId);
    if (!opening) {
      opening = this.kind.open(assetId);
      this.opening.set(assetId, opening);
      opening.then(
        (value) => {
          this.opening.delete(assetId);
          if (this.closed) return this.kind.close(value);
          this.open.set(assetId, { value, usedAt: performance.now() });
          this.tidy();
        },
        (error) => {
          if (this.closed) return;
          this.onProblem(assetId, error);
          setTimeout(() => this.opening.delete(assetId), RETRY_MS);
        },
      );
    }
    return opening;
  }

  private tidy() {
    const { kind, open } = this;
    let size = 0;
    for (const { value } of open.values()) size += kind.size(value);
    for (const [assetId, { value, usedAt }] of open) {
      if (size <= kind.most || performance.now() - usedAt < RECENT_MS) return;
      if (kind.busy(value)) continue;
      size -= kind.size(value);
      open.delete(assetId);
      kind.close(value);
    }
  }

  close() {
    this.closed = true;
    for (const { value } of this.open.values()) this.kind.close(value);
    this.open.clear();
  }
}

export class Files {
  /** Set this again whenever it changes: files are opened once they are made. */
  known: Known & { stopped?: Stopped } = { isPending: true };
  private readonly problems = new Map<string, string>();
  /** Video and sound. */
  readonly media: Shelf<SourceFile>;
  readonly stills: Shelf<Picture & { image: ImageBitmap }>;

  constructor(onProblem: () => void) {
    const explain = async (assetId: string, error: unknown) => {
      this.problems.set(assetId, await problemWith(assetId, error));
      onProblem();
    };
    /** Files with a part that could not be read. */
    const faulty = new Set<string>();
    const onFault = async (assetId: string, error: unknown) => {
      if (!error) {
        if (faulty.delete(assetId)) this.problems.delete(assetId);
        return;
      }
      if (faulty.has(assetId)) return;
      faulty.add(assetId);
      console.warn("A part of a file could not be read", error);
      const problem = await problemWith(assetId, new PartError());
      if (!faulty.has(assetId)) return;
      this.problems.set(assetId, problem);
      onProblem();
    };
    const open =
      <T>(read: (assetId: string) => Promise<T>) =>
      async (assetId: string) => {
        const value = await read(assetId);
        faulty.delete(assetId);
        this.problems.delete(assetId);
        return value;
      };
    this.media = new Shelf<SourceFile>(
      {
        made: (id) => madeFile(this.known, id, ["proxy"]) !== undefined,
        open: open((id) => openFile(fileUrl(id, "proxy"), (error) => void onFault(id, error))),
        size: () => 1,
        most: MOST_FILES,
        close: (file) => file.close(),
        busy: (file) => file.busy,
      },
      explain,
    );
    this.stills = new Shelf(
      {
        made: (id) =>
          madeFile(this.known, id, [this.isVideo(id) ? "proxy" : "original"]) !== undefined,
        open: open((id) => (this.isVideo(id) ? firstPicture(id) : readStill(id))),
        size: ({ image }) => image.width * image.height,
        most: MOST_PIXELS,
        close: ({ image }) => image.close(),
        busy: () => false,
      },
      explain,
    );
  }

  /** A graphic can hold a video where a picture belongs. */
  private isVideo(assetId: string) {
    return this.known.data?.find((a) => a.id === assetId)?.kind === "video";
  }

  /** Why a file cannot be shown or heard, for people. */
  problemOf(assetId: string): string | null {
    const asset = this.known.data?.find((a) => a.id === assetId);
    const stopped = this.known.stopped?.[assetId];
    return (asset && unfinished(asset, stopped)) ?? this.problems.get(assetId) ?? null;
  }

  close() {
    this.media.close();
    this.stills.close();
  }
}

/** A file opened, but a part of it cannot be read. */
class PartError extends Error {}

/** What to say about a file that the server has not made, or cannot make. */
function unfinished(asset: Asset, stopped?: string): string | null {
  const { name, status, error } = asset;
  if (status === "failed") return `"${name}" cannot be used. ${error ?? "Upload it again."}`;
  if (!lacksPreview(asset)) return null;
  if (status === "ready" && stopped) return `"${name}" has no preview. ${stopped}`;
  return `"${name}" is getting ready. It plays here as soon as it is.`;
}

/** A video inside a graphic stands still at its start, as in the export. */
async function firstPicture(assetId: string) {
  const file = await openFile(fileUrl(assetId, "proxy"), () => {});
  try {
    await file.load(0);
    const picture = file.held(0);
    if (!picture) throw new UnplayableError();
    const image = await createImageBitmap(picture.image as ImageBitmapSource);
    return { image, width: image.width, height: image.height, opaque: true };
  } finally {
    file.close();
  }
}

async function readStill(assetId: string) {
  const response = await fetch(fileUrl(assetId, "original"));
  if (!response.ok) throw new Error(`No picture for ${assetId}`);
  const blob = await response.blob();
  const full = await createImageBitmap(blob).catch(() => {
    throw new UnplayableError();
  });
  const opaque = blob.type === "image/jpeg";
  const longest = Math.max(full.width, full.height);
  if (longest <= LONGEST) return { image: full, width: full.width, height: full.height, opaque };
  const image = await createImageBitmap(full, {
    resizeWidth: Math.max(1, Math.round((full.width * LONGEST) / longest)),
    resizeHeight: Math.max(1, Math.round((full.height * LONGEST) / longest)),
    resizeQuality: "high",
  });
  full.close();
  return { image, width: image.width, height: image.height, opaque };
}

async function problemWith(assetId: string, error: unknown): Promise<string> {
  try {
    const asset = await read(api.assets[":id"].$get({ param: { id: assetId } }));
    const { name } = asset;
    const reason = unfinished(asset);
    if (reason) return reason;
    if (error instanceof UnplayableError) {
      return `This browser cannot play "${name}". Update it, or try another browser.`;
    }
    if (error instanceof PartError) {
      return `This part of "${name}" cannot be played. Try again, or upload the file again.`;
    }
    return `"${name}" did not load. Trying again.`;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      return "The file for this clip was deleted. Remove the clip, or add the file again.";
    }
    return e instanceof ApiError ? e.message : "A file did not load. Trying again.";
  }
}
