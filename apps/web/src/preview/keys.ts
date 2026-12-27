import { projectDurationMs, snapToFrame } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import { options } from "./options.ts";

const FASTEST = 8;

/** Keys that work anywhere in the editor, except while typing or in a menu. */
export function shortcuts(editor: Editor): [combo: string, label: string, run: () => void][] {
  /** Plays in a direction. Pressed again, twice as fast. */
  const shuttle = (direction: 1 | -1) => () => {
    const { playing, rate, play } = playback.getState();
    const same = playing && Math.sign(rate) === direction;
    play(same ? direction * Math.min(FASTEST, Math.abs(rate) * 2) : direction);
  };
  const mark = (edge: "startMs" | "endMs") => () => {
    const { doc } = editor.getState();
    const duration = projectDurationMs(doc);
    const ms = snapToFrame(playback.getState().timeMs, doc.canvas);
    const range = { startMs: 0, endMs: duration, ...options.getState().range, [edge]: ms };
    if (range.startMs >= range.endMs) {
      if (edge === "startMs") range.endMs = duration;
      else range.startMs = 0;
    }
    if (range.startMs < range.endMs) options.setState({ range, loop: true });
  };
  return [
    ["j", "Play backwards. Again: faster", shuttle(-1)],
    ["k", "Stop", () => playback.getState().pause()],
    ["l", "Play. Again: faster", shuttle(1)],
    ["i", "Loop from here", mark("startMs")],
    ["o", "Loop up to here", mark("endMs")],
    ["shift+l", "Loop on or off", toggleLoop],
    ["f", "Full screen", toggleFullScreen],
    ["z", "Picture at full size, or fit again", toggleZoom],
  ];
}

/** Turning the loop off also forgets the range. */
export function toggleLoop() {
  const { loop } = options.getState();
  options.setState(loop ? { loop: false, range: null } : { loop: true });
}

const toggleZoom = () => options.setState((s) => ({ zoom: s.zoom === null ? 1 : null }));

export function toggleFullScreen() {
  const preview = document.querySelector("[data-preview]");
  if (document.fullscreenElement) void document.exitFullscreen();
  else void preview?.requestFullscreen().catch(() => {});
}
