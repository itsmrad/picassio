import type { Op } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import { useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import type { Edit } from "./types.ts";
import { whereIs } from "./words.ts";

/** Selects clips and moves the playhead to them, unless it is already there. */
export function useMarkClips() {
  const editor = useEditorStore();
  return (clipIds: string[]) => {
    const { doc, select, say } = editor.getState();
    const place = whereIs(doc, clipIds);
    if (!place) return say("This change has no clips on the timeline.");
    select(place.clipIds);
    const { timeMs, seek } = playback.getState();
    if (timeMs < place.startMs || timeMs >= place.endMs) seek(place.startMs);
  };
}

/** Marks what one edit changed. The project's history knows which clips those are. */
export function useMarkEdit() {
  const editor = useEditorStore();
  const mark = useMarkClips();
  return async ({ revision }: Edit) => {
    const { projectId, say } = editor.getState();
    try {
      const changes = await read(
        api.projects[":id"].changes.$get({
          param: { id: projectId },
          query: { after: String(revision - 1) },
        }),
      );
      const effects = changes.find((c) => c.revision === revision)?.effects ?? [];
      mark(effects.flatMap((e) => (e.target.startsWith("clip:") ? [e.target.slice(5)] : [])));
    } catch (error) {
      say((error as Error).message, "error");
    }
  };
}

/** Marks the clips that edits would change. Clips they would add are not there yet. */
export function useMarkOps() {
  const editor = useEditorStore();
  const mark = useMarkClips();
  return (ops: Op[]) => {
    const named = JSON.stringify(ops);
    const clips = editor.getState().doc.tracks.flatMap((t) => t.clips);
    mark(clips.flatMap((c) => (named.includes(`"${c.id}"`) ? [c.id] : [])));
  };
}
