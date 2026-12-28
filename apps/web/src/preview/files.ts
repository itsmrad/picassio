import { type Asset, fileUrl, type Known, madeFile, type PreviewFile } from "../dock/assets.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { openFile, type Picture, type SourceFile, UnplayableError } from "./media.ts";
import { lacksPreview, type Preparing } from "./preparing.ts";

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
/** The first part of a copy has four seconds, and is there once the copy is a little longer. */
const FIRST_PART_MS = 5000;

type AnyFile = PreviewFile | "parts";

interface Kind<T> {
  /** The best file that can be opened now. */
  made(assetId: string): AnyFile | undefined;
  open(assetId: string, file: AnyFile): Promise<T>;
  size(value: T): number;
  most: number;
  close(value: T): void;
  busy(value: T): boolean;
}

interface Opening<T> {
  file: AnyFile;
  value: Promise<T>;
  failed: boolean;
  /** Set when it is open, but the file it replaces is still being read. */
  waiting?: T;
}

export class Shelf<T> {
  private readonly kind: Kind<T>;
  private readonly onProblem: (assetId: string, error: unknown) => void;
  /** Longest unused first. */
  private readonly open = new Map<string, { value: T; file: AnyFile; usedAt: number }>();
  private readonly opening = new Map<string, Opening<T>>();
  private closed = false;

  constructor(kind: Kind<T>, onProblem: (assetId: string, error: unknown) => void) {
    this.kind = kind;
    this.onProblem = onProblem;
  }

  get(assetId: string): T | null {
    const found = this.open.get(assetId);
    if (!found) return null;
    this.open.delete(assetId);
    this.open.set(assetId, { ...found, usedAt: performance.now() });
    return found.value;
  }

  has = (assetId: string) => this.open.has(assetId);

  /** `null` while the server is still making the file. */
  ready(assetId: string): Promise<T> | null {
    const file = this.kind.made(assetId);
    this.takeOver(assetId);
    const open = this.get(assetId);
    // Another file is better than the open one: it takes over once it is open too.
    const settled =
      !file || this.open.get(assetId)?.file === file || (open && this.kind.busy(open));
    if (open && settled) return Promise.resolve(open);
    if (!file) return null;
    let opening = this.opening.get(assetId);
    // After one file failed, another need not wait.
    if (!opening || (opening.failed && opening.file !== file)) {
      const started: Opening<T> = { file, value: this.kind.open(assetId, file), failed: false };
      opening = started;
      this.opening.set(assetId, started);
      started.value.then(
        (value) => {
          if (this.closed) return this.kind.close(value);
          started.waiting = value;
          this.takeOver(assetId);
        },
        (error) => {
          started.failed = true;
          if (this.closed) return;
          this.onProblem(assetId, error);
          setTimeout(() => {
            if (this.opening.get(assetId) === started) this.opening.delete(assetId);
          }, RETRY_MS);
        },
      );
    }
    return open ? Promise.resolve(open) : opening.value;
  }

  /** Puts a file that has opened in place of the one before it, unless that is being read. */
  private takeOver(assetId: string) {
    const { waiting, file } = this.opening.get(assetId) ?? {};
    const before = this.open.get(assetId)?.value;
    if (!waiting || !file || (before && this.kind.busy(before))) return;
    this.opening.delete(assetId);
    if (before) this.kind.close(before);
    this.open.set(assetId, { value: waiting, file, usedAt: performance.now() });
    this.tidy();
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
    for (const { waiting } of this.opening.values()) if (waiting) this.kind.close(waiting);
    this.open.clear();
    this.opening.clear();
  }
}

export class Files {
  /** Set this again whenever it changes: files are opened once they are made. */
  known: Known & { preparing?: Preparing } = { isPending: true };
  /** Addresses of files that cannot play here, so that the next best one is taken. */
  private readonly unplayable = new Set<string>();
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
      <T>(read: (assetId: string, file: AnyFile) => Promise<T>) =>
      async (assetId: string, file: AnyFile) => {
        const value = await read(assetId, file);
        faulty.delete(assetId);
        this.problems.delete(assetId);
        return value;
      };
    this.media = new Shelf<SourceFile>(
      {
        // Making a copy can take minutes. Until then the original plays, or what is made so far.
        made: (id) => {
          const plays = (file: AnyFile) => !this.unplayable.has(urlOf(id, file));
          const file = madeFile(this.known, id, plays("original") ? PLAYABLE : ["proxy"]);
          if (file || !this.isVideo(id) || !plays("parts")) return file;
          const { durationMs } = this.known.data!.find((a) => a.id === id)!;
          const madeMs = ((this.known.preparing?.[id] ?? 0) / 100) * (durationMs ?? 0);
          return madeMs > FIRST_PART_MS ? "parts" : undefined;
        },
        open: open(async (id, file) => {
          const url = urlOf(id, file);
          const kind = file === "original" || file === "parts" ? file : "copy";
          try {
            return await openFile(url, (error) => void onFault(id, error), kind);
          } catch (error) {
            if (error instanceof UnplayableError && kind !== "copy") this.unplayable.add(url);
            throw error;
          }
        }),
        size: () => 1,
        most: MOST_FILES,
        close: (file) => file.close(),
        busy: (file) => file.busy,
      },
      explain,
    );
    this.stills = new Shelf(
      {
        made: (id) => madeFile(this.known, id, [this.isVideo(id) ? "proxy" : "original"]),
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

  /** Why a file cannot be shown or heard, for people. `missing`: its picture is not here. */
  problemOf(assetId: string, missing = false): string | null {
    const asset = this.known.data?.find((a) => a.id === assetId);
    const preparing = this.known.preparing?.[assetId];
    const waits = asset && (missing || !this.media.has(assetId)) && unfinished(asset, preparing);
    return waits || (this.problems.get(assetId) ?? null);
  }

  close() {
    this.media.close();
    this.stills.close();
  }
}

const PLAYABLE: PreviewFile[] = ["proxy", "original"];

const urlOf = (assetId: string, file: AnyFile) =>
  file === "parts" ? `/api/assets/${assetId}/parts/parts.m3u8` : fileUrl(assetId, file);

/** A file opened, but a part of it cannot be read. */
class PartError extends Error {}

/** What to say about a file that the server has not made, or cannot make. */
function unfinished(asset: Asset, percent?: number): string | null {
  const { name, status, error } = asset;
  if (status === "failed") return `"${name}" cannot be used. ${error ?? "Upload it again."}`;
  if (!lacksPreview(asset)) return null;
  // The server gives a file without a preview an error only when none will come.
  if (status === "ready" && error) return `"${name}" has no preview. ${error}`;
  const share = percent && percent >= 1 ? `, ${Math.floor(percent)}% done` : "";
  return `"${name}" is getting ready${share}. It plays here as soon as it is.`;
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
