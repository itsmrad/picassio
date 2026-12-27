import type { ProjectDoc } from "@picassio/core";
import { missingFonts } from "@picassio/render";
import { useMemo } from "react";

/** Warns about text no font can draw. `clipIds` limits it to some clips. */
export function MissingLetters({
  doc,
  clipIds,
  className = "",
}: {
  doc: ProjectDoc;
  clipIds?: readonly string[];
  className?: string;
}) {
  const missing = useMemo(() => missingFonts(doc), [doc]);
  const found = missing.filter((m) => !clipIds || clipIds.includes(m.clipId));
  if (!found.length) return null;
  const languages = [...new Set(found.map((m) => m.language))];
  const unnamed = languages.filter((l) => l === "these characters");
  const named = languages.filter((l) => l !== "these characters");
  const what = named.length
    ? `Some ${named.join(" and ")} text`
    : `Some characters (${[...new Set(found.flatMap((m) => [...m.characters]))].slice(0, 8).join(" ")})`;
  return (
    <p role="status" className={`text-sm text-warn ${className}`}>
      {what} can't be shown yet and will be missing from the video.
      {unnamed.length > 0 && named.length > 0 && " Some other characters will be missing too."}
    </p>
  );
}
