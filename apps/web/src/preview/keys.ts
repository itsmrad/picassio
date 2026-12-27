import { projectDurationMs, snapToFrame } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import type { Action } from "../ui/shortcuts.ts";
import { options } from "./options.ts";
import { isVertical } from "./stage.ts";

const FASTEST = 8;

/** Keys that work anywhere in the editor, except while typing or in a menu. */
export function shortcuts(editor: Editor): Action[] {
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
  const action = (key: string, label: string, run: () => void, checked?: () => boolean) => ({
    label,
    group: "Preview",
    keys: [key],
    run,
    checked,
  });
  return [
    action("j", "Play backwards. Again: faster", shuttle(-1)),
    action("k", "Stop", () => playback.getState().pause()),
    action("l", "Play. Again: faster", shuttle(1)),
    action("i", "Loop from here", mark("startMs")),
    action("o", "Loop up to here", mark("endMs")),
    action("shift+l", "Loop on or off", toggleLoop, () => options.getState().loop),
    action("f", "Full screen", toggleFullScreen),
    action("z", "Picture at full size, or fit again", toggleZoom),
  ];
}

const SPEEDS = [0.5, 1, 1.5, 2];
const ZOOMS = [null, 0.5, 1, 2];

/** What the menus under the picture hold. */
export function previewChoices(editor: Editor) {
  const group = "Preview";
  return {
    speeds: SPEEDS.map(
      (speed): Action => ({
        label: `Playback speed ${speed}×`,
        short: `${speed}×`,
        group,
        run: () => playback.getState().setSpeed(speed),
        checked: () => playback.getState().speed === speed,
      }),
    ),
    zooms: ZOOMS.map((zoom): Action => {
      const short = zoom === null ? "Fit" : `${zoom * 100}%`;
      return {
        label: `Picture size: ${short}`,
        short,
        group,
        run: () => options.setState({ zoom }),
        checked: () => options.getState().zoom === zoom,
      };
    }),
    guides: {
      label: "Show the area that apps leave free",
      also: "safe area guides",
      group,
      run: () => options.setState((s) => ({ guides: !s.guides })),
      checked: () => options.getState().guides,
      blocked: () =>
        !isVertical(editor.getState().doc.canvas) && "This is only for vertical videos.",
    } as Action,
  };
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
