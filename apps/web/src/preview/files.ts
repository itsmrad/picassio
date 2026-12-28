import { type Asset, fileUrl, type Known, madeFile, type PreviewFile } from "../dock/assets.ts";
import { ApiError, api, read } from "../lib/api.ts";
import {
  howFar,
  isFilm,
  isGoing,
  type Making,
  stepOf,
  stillAt,
  stillUrl,
} from "../making/making.ts";
import { openFile, type Picture, type SourceFile, UnplayableError } from "./media.ts";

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
  /** The best file that can be opened now. */
  made(assetId: string): PreviewFile | undefined;
  open(assetId: string, file: PreviewFile): Promise<T>;
  size(value: T): number;
  most: number;
  close(value: T): void;
  busy(value: T): boolean;
}

interface Opening<T> {
  file: PreviewFile;
  value: Promise<T>;
  failed: boolean;
  /** Set when it is open, but the file it replaces is still being read. */
  waiting?: T;
}

export class Shelf<T> {
  private readonly kind: Kind<T>;
  private readonly onProblem: (assetId: string, error: unknown) => void;
  /** Longest unused first. */
  private readonly open = new Map<string, { value: T; file: PreviewFile; usedAt: number }>();
  private readonly opening = new Map<string, Opening<T>>();
  /** Replaced while they were still being read. */
  private readonly leaving = new Set<T>();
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
    const from = this.open.get(assetId)?.file;
    // Another file is better than the open one: it takes over once it is open too.
    const settled = !file || from === file || (open && from !== "parts" && this.kind.busy(open));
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
          // Another file has the same address by now.
          if (this.opening.get(assetId) !== started) return this.kind.close(value);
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

  /** The server deletes parts some time after the copy is whole, so nobody may stay on them. */
  leaveParts() {
    const old = [...this.open].filter(([, { file }]) => file === "parts");
    for (const [assetId] of old) this.ready(assetId)?.catch(() => {});
  }

  /** Its address has another file now, so it is opened again. */
  replace(assetId: string) {
    const open = this.open.get(assetId);
    this.open.delete(assetId);
    this.opening.delete(assetId);
    if (open && this.kind.busy(open.value)) this.leaving.add(open.value);
    else if (open) this.kind.close(open.value);
  }

  /**
   * Puts a file that has opened in place of the one before it, unless that is being read. Parts
   * are replaced even then, and closed later: whatever starts from now on reads the copy.
   */
  private takeOver(assetId: string) {
    for (const value of this.leaving) {
      if (this.kind.busy(value)) continue;
      this.leaving.delete(value);
      this.kind.close(value);
    }
    const { waiting, file } = this.opening.get(assetId) ?? {};
    const before = this.open.get(assetId);
    const isRead = before && this.kind.busy(before.value);
    if (!waiting || !file || (isRead && before.file !== "parts")) return;
    this.opening.delete(assetId);
    if (isRead) this.leaving.add(before.value);
    else if (before) this.kind.close(before.value);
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
    for (const value of this.leaving) this.kind.close(value);
    this.leaving.clear();
    this.open.clear();
    this.opening.clear();
  }
}

export class Files {
  private known: Known & { makings?: Making[] } = { isPending: true };
  /** By address: a picture that stands for a film until it plays. Null while it loads. */
  private readonly standIns = new Map<string, Awaited<ReturnType<typeof readPicture>> | null>();
  private readonly onNews: () => void;
  /** Addresses of files that cannot play here, so that the next best one is taken. */
  private readonly unplayable = new Set<string>();
  private readonly problems = new Map<string, string>();
  /** Video and sound. */
  readonly media: Shelf<SourceFile>;
  readonly stills: Shelf<Picture & { image: ImageBitmap }>;

  constructor(onProblem: () => void) {
    this.onNews = onProblem;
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
      <T>(read: (assetId: string, file: PreviewFile) => Promise<T>) =>
      async (assetId: string, file: PreviewFile) => {
        const value = await read(assetId, file);
        faulty.delete(assetId);
        this.problems.delete(assetId);
        return value;
      };
    this.media = new Shelf<SourceFile>(
      {
        // Making a copy can take minutes. Until then the original plays, or what is made so far.
        made: (id) => {
          const plays = PLAYABLE.filter((file) => !this.unplayable.has(urlOf(id, file)));
          return madeFile(this.known, id, plays);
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

  /** Call this whenever something changes: files are opened once they are made. */
  know(now: Files["known"]) {
    const before = this.known.data;
    for (const { id, better } of now.data ?? []) {
      if (better && before?.some((a) => a.id === id && !a.better)) this.media.replace(id);
    }
    this.known = now;
  }

  /** The picture of the shot at this moment, for a film that cannot be played yet. */
  standIn(assetId: string, sourceMs: number): Picture | null {
    const asset = this.known.data?.find((a) => a.id === assetId);
    const still = stillAt(asset?.stills, sourceMs);
    if (!still || !asset?.projectId) return null;
    const url = stillUrl(asset.projectId, still.still);
    const known = this.standIns.get(url);
    if (known !== undefined) return known;
    this.standIns.set(url, null);
    readPicture(url).then(
      (picture) => {
        if (!this.standIns.has(url)) return picture.image.close();
        this.standIns.set(url, picture);
        this.onNews();
      },
      () => void setTimeout(() => this.standIns.delete(url), RETRY_MS),
    );
    return null;
  }

  /** A graphic can hold a video where a picture belongs. */
  private isVideo(assetId: string) {
    return this.known.data?.find((a) => a.id === assetId)?.kind === "video";
  }

  /** Why a file cannot be shown or heard, for people. `missing`: its picture is not here. */
  problemOf(assetId: string, missing = false): string | null {
    const asset = this.known.data?.find((a) => a.id === assetId);
    const making = this.known.makings?.find((one) => one.assetId === assetId && isGoing(one));
    const waits = asset && (missing || !this.media.has(assetId)) && unfinished(asset, making);
    return waits || (this.problems.get(assetId) ?? null);
  }

  close() {
    for (const picture of this.standIns.values()) picture?.image.close();
    this.standIns.clear();
    this.media.close();
    this.stills.close();
  }
}

const PLAYABLE: PreviewFile[] = ["proxy", "original", "parts"];

const urlOf = (assetId: string, file: PreviewFile) =>
  file === "parts" ? `/api/assets/${assetId}/parts/parts.m3u8` : fileUrl(assetId, file);

/** A file opened, but a part of it cannot be read. */
class PartError extends Error {}

/** What to say about a file that the server has not made, or cannot make. */
function unfinished(asset: Asset, making?: Making): string | null {
  const { name, status, error } = asset;
  if (status === "failed") return `"${name}" cannot be used. ${error ?? "Upload it again."}`;
  if (!lacksPreview(asset)) return null;
  // The server gives a file without a preview an error only when none will come.
  if (status === "ready" && error) return `"${name}" has no preview. ${error}`;
  if (making && isFilm(making)) {
    const far = making.status === "running" ? `, ${howFar(making)}` : "";
    return `"${name}": ${stepOf(making)}${far}. You see a picture of each shot until it plays.`;
  }
  const far = making && making.progress > 0 ? `, ${howFar(making)}` : "";
  return `"${name}" is getting ready${far}. It plays here as soon as it is.`;
}
const lacksPreview = ({ kind, files }: Asset) =>
  !files.includes(kind === "image" ? "original" : "proxy");

/** A video inside a graphic stands still at its start, as in the export. */
async function firstPicture(assetId: string) {
  const file = await openFile(fileUrl(assetId, "proxy"), () => {});
  try {
    await file.load(0);
    const picture = file.held(0);
    if (!picture) throw new UnplayableError();
    const image = await createImageBitmap(picture.image as ImageBitmapSource);
    return { image, width: image.width, height: image.height, opaque: picture.opaque };
  } finally {
    file.close();
  }
}

const readStill = (assetId: string) => readPicture(fileUrl(assetId, "original"));
async function readPicture(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No picture at ${url}`);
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
