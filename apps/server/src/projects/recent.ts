import { freeze, type ProjectDoc } from "@picassio/core";

/** A project's content as it was at one moment. */
export interface Known {
  revision: number;
  updatedAt: Date;
  doc: ProjectDoc;
}

/** Characters of JSON, of all projects together. Each takes 1 to 5 bytes, so this is under 200 MB. */
const MAX_SIZE = 40_000_000;
/** What a project takes besides its clips, media, and markers. */
const BASE_SIZE = 1000;
const sizes = new WeakMap<object, number>();

function sizeOf(doc: ProjectDoc) {
  let size = BASE_SIZE;
  for (const part of [
    ...doc.tracks.flatMap((t) => t.clips),
    ...Object.values(doc.assets),
    ...doc.markers,
  ]) {
    // An edit keeps the parts it does not touch, so only the new ones are measured.
    const known = sizes.get(part) ?? JSON.stringify(part).length;
    sizes.set(part, known);
    size += known;
  }
  return size;
}

/**
 * Projects this process read or saved last. Reading and checking one of 300 clips takes far longer
 * than an edit of it. The database stays the judge: it says whether the content is still the same.
 */
export class Recent {
  private readonly known = new Map<string, Known & { size: number }>();
  private size = 0;
  private readonly maxSize: number;

  constructor(maxSize = MAX_SIZE) {
    this.maxSize = maxSize;
  }

  get = (projectId: string): Known | undefined => this.known.get(projectId);

  /** Only for content that is saved for certain, so never from inside a transaction that wrote it. */
  keep(projectId: string, { revision, updatedAt, doc }: Known) {
    this.forget(projectId);
    // Shared by every request from now on.
    const known = { revision, updatedAt, doc: freeze(doc, true), size: sizeOf(doc) };
    this.known.set(projectId, known);
    this.size += known.size;
    // The one used longest ago is first.
    for (const oldest of this.known.keys()) {
      if (this.size <= this.maxSize) return;
      this.forget(oldest);
    }
  }

  private forget(projectId: string) {
    this.size -= this.known.get(projectId)?.size ?? 0;
    this.known.delete(projectId);
  }
}
