import { type ProjectDoc, projectDurationMs } from "@picassio/core";
import { sec } from "../time.ts";
import type { Fault } from "./faults.ts";
import { OPENING_MS } from "./moments.ts";
import { isOnlyWords } from "./pictures.ts";

/** Words over a background are no opening, whatever kind of film it is. Reads only the project, so it is instant. */
export function openingFaults(doc: ProjectDoc): Fault[] {
  const length = projectDurationMs(doc);
  const bare = OPENING_MS.filter((ms) => ms < length && isOnlyWords(doc, ms));
  if (!bare.length) return [];
  return [
    {
      atMs: bare[0]!,
      what: `The film opens on words over a background: cover them, and nothing is left at ${bare.map((ms) => `${sec(ms)}s`).join(", ")}.`,
      fix: "Open on the most surprising thing of the film itself, large and already doing something: a real picture or clip of it with find_pictures if you have it, the user's own, or a drawn one with graphic. A few words may stand on it.",
      isSure: true,
    },
  ];
}
