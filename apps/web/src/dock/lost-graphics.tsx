import type { ProjectDoc } from "@picassio/core";
import { lostGraphics } from "@picassio/render";
import { clock } from "./clock.ts";

export { readGraphic } from "@picassio/graphics";

/** Warns about graphics that stay empty. `clipIds` limits it to some clips. */
export function LostGraphics({
  doc,
  clipIds,
  className = "",
}: {
  doc: ProjectDoc;
  clipIds?: readonly string[];
  className?: string;
}) {
  const found = lostGraphics(doc).filter((c) => !clipIds || clipIds.includes(c.id));
  if (!found.length) return null;
  const first = clock(Math.min(...found.map((c) => c.startMs)));
  const [what, them] =
    found.length === 1
      ? [`The graphic at ${first}`, "it"]
      : [`${found.length} graphics, the first at ${first},`, "them"];
  return (
    <p role="status" className={`text-sm text-warn ${className}`}>
      {what} can't be shown and will be missing from the video. Reload the page, or replace {them}.
    </p>
  );
}
