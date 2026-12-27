import type { Asset } from "../assets/service.ts";

/** Raise this when the results of `lookAt` change, so that stored ones are made again. */
const VERSION = 3;
/** What was seen in a video is stored in parts of this length. */
export const PART_MS = 60_000;

type Seen = Pick<Asset, "id" | "durationMs">;
export const lookKey = ({ id }: Seen, part: number) => `assets/${id}/look${VERSION}-${part}`;

/** Everything that may be stored about a video, to remove with it. */
export const lookKeys = (asset: Seen) =>
  // Pictures have no length and one part.
  Array.from({ length: Math.ceil((asset.durationMs || 1) / PART_MS) }, (_, n) => lookKey(asset, n));
