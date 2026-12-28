import { createHash } from "node:crypto";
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
    // In order, the stems that start most alike are next to each other.
    const stems = [...new Set(ids.map((id) => split(id).stem))].sort();
    const lengths = new Map(
      stems.map((stem, i) => [
        stem,
        Math.max(3, 1 + sameStart(stem, stems[i - 1]), 1 + sameStart(stem, stems[i + 1])),
      ]),
    );
    for (const id of ids) {
      const { stem, piece } = split(id);
      this.byId.set(id, plainRef(id, stem.slice(0, lengths.get(stem)) + piece));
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

/**
 * Refs also stand outside the part of a request that is marked as material. In a project from
 * somebody else an id can be any text, so one that is not a short, plain name gets another.
 */
const plainRef = (id: string, ref: string) =>
  /^[\w-]{1,16}$/.test(ref) ? ref : `x${createHash("sha256").update(id).digest("hex").slice(0, 8)}`;

/** Cutting a clip adds "_2", "_3" to its id. That part stays visible, so pieces look related. */
function split(id: string) {
  const [, stem, piece = ""] = /^(?:clip_|trk_|ast_)?(.*?)(_\d+)?$/s.exec(id)!;
  return { stem: stem!, piece };
}

function sameStart(a: string, b = "") {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

/** Documents never change in place, so the names of one are worked out once. */
const known = new WeakMap<ProjectDoc, Refs>();

export function clipRefs(doc: ProjectDoc): Refs {
  let refs = known.get(doc);
  if (!refs) {
    const ids = doc.tracks.flatMap((t) => t.clips.map((c) => c.id));
    refs = new Refs("clip", ids);
    known.set(doc, refs);
  }
  return refs;
}
