import type { ProjectDoc } from "@picassio/core";
import { AppError } from "../errors.ts";

/**
 * Short names for clips, tracks, and assets, so a model reads and writes "k3x" and not
 * "clip_k3x9f2m1q8zb". A ref is the start of the id, as long as it needs to be to stay unique.
 */
export class Refs {
  private readonly byId = new Map<string, string>();
  private readonly ids: string[];
  private readonly what: string;
  private readonly names: Map<string, string>;

  /** `names` holds id and name of things that people also call by their name, such as files. */
  constructor(what: string, ids: string[], names: [string, string][] = []) {
    this.what = what;
    this.names = new Map(names);
    this.ids = ids;
    const stems = new Set(ids.map((id) => split(id).stem));
    for (const id of ids) {
      const { stem, piece } = split(id);
      let length = Math.min(3, stem.length);
      while (length < stem.length && isShared(stem, length, stems)) length++;
      this.byId.set(id, stem.slice(0, length) + piece);
    }
  }

  of = (id: string) => this.byId.get(id) ?? id;

  /** The id behind a ref. Also takes whole ids, and refs from before a newer id made them longer. */
  find(ref: string): string {
    const wanted = ref.trim();
    if (this.byId.has(wanted)) return wanted;
    const exact = this.ids.filter((id) => this.byId.get(id) === wanted);
    if (exact.length === 1) return exact[0]!;
    const named = this.ids.filter((id) => this.names.get(id) === wanted);
    if (named.length === 1) return named[0]!;
    const { stem, piece } = split(wanted);
    const starts = this.ids.filter((id) => {
      const own = split(id);
      return own.piece === piece && stem.length >= 3 && own.stem.startsWith(stem);
    });
    if (starts.length === 1) return starts[0]!;
    const known = [...this.byId.values()];
    const list = known.slice(0, 40).join(", ") + (known.length > 40 ? ", ..." : "");
    throw new AppError(
      422,
      "unknown_ref",
      starts.length
        ? `"${ref}" could be ${starts.map(this.of).join(" or ")}. Use the longer name.`
        : `There is no ${this.what} "${ref}". There ${known.length === 1 ? "is" : "are"}: ${list || "none"}.`,
    );
  }
}

/** Cutting a clip adds "_2", "_3" to its id. That part stays visible, so pieces look related. */
function split(id: string) {
  const [, stem, piece = ""] = /^(?:clip_|trk_|ast_)?(.*?)(_\d+)?$/.exec(id)!;
  return { stem: stem!, piece };
}

function isShared(stem: string, length: number, stems: Set<string>) {
  const start = stem.slice(0, length);
  for (const other of stems) if (other !== stem && other.startsWith(start)) return true;
  return false;
}

export const clipRefs = (doc: ProjectDoc) =>
  new Refs(
    "clip",
    doc.tracks.flatMap((t) => t.clips.map((c) => c.id)),
  );
