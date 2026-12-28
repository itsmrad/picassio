import { findClip } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";

/**
 * Moves the playhead to where a new clip can be seen. When the clip goes away again, as after an undo,
 * the playhead goes back, unless the person has moved it since.
 */
export function showAdded(editor: Editor, clipId: string, atMs: number) {
  const { timeMs: before, seek } = playback.getState();
  seek(atMs);
  const stop = editor.subscribe(({ settled }) => {
    const moved = playback.getState().timeMs !== atMs;
    if (!moved && findClip(settled, clipId)) return;
    stop();
    if (!moved) seek(before);
  });
}
