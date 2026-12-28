import { freeze, type ProjectDoc } from "@picassio/core";

/** A project's content as it was at one moment. */
export interface Known {
  revision: number;
  updatedAt: Date;
  doc: ProjectDoc;
}

/** Of all projects together. An ordinary clip takes about 600 bytes, so this is around 60 MB. */
const MAX_CLIPS = 100_000;
const clipsIn = ({ doc }: Known) => doc.tracks.reduce((sum, t) => sum + t.clips.length, 1);

/**
 * Projects this process read or saved last. Reading and checking one of 300 clips takes far longer
 * than an edit of it. The database stays the judge: it says whether the content is still the same.
 */
export class Recent {
  private readonly known = new Map<string, Known>();
  private clips = 0;
  private readonly maxClips: number;

  constructor(maxClips = MAX_CLIPS) {
    this.maxClips = maxClips;
  }

  get = (projectId: string) => this.known.get(projectId);

  /** Only for content that is saved for certain, so never from inside a transaction that wrote it. */
  keep(projectId: string, { revision, updatedAt, doc }: Known) {
    this.forget(projectId);
    // Shared by every request from now on.
    const known = { revision, updatedAt, doc: freeze(doc, true) };
    this.known.set(projectId, known);
    this.clips += clipsIn(known);
    // The one used longest ago is first.
    for (const oldest of this.known.keys()) {
      if (this.clips <= this.maxClips) return;
      this.forget(oldest);
    }
  }

  private forget(projectId: string) {
    const known = this.known.get(projectId);
    if (!known) return;
    this.known.delete(projectId);
    this.clips -= clipsIn(known);
  }
}
