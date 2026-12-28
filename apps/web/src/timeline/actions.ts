import {
  type Clip,
  findClip,
  isSourced,
  type OpInput,
  projectDurationMs,
  snapToFrame,
  type Track,
  type TrackRole,
  TransitionType,
} from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import type { Action } from "../ui/shortcuts.ts";
import * as act from "./commands.ts";
import { newTrack } from "./edit.ts";
import { view, zoomTo, zoomToFit } from "./view.ts";

/**
 * Everything the timeline can do. Keys, menus, buttons, tooltips, the shortcut sheet, and Ctrl+K
 * all read these.
 */

const ZOOM_STEP = 1.4;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];

type More = Omit<Action, "label" | "group" | "run">;
const action = (label: string, run: () => void, more: More = {}): Action => ({
  label,
  group: "Timeline",
  // A drag in progress would be mixed up by any other change.
  run: () => void (view.getState().dragging || run()),
  ...more,
});

/** What somebody who may only look can do: play, go to a moment, and zoom. */
export function watchingActions(editor: Editor): Action[] {
  const all = timelineActions(editor);
  return [
    ...[all.play, all.frameBack, all.frameForward, all.framesBack, all.framesForward],
    ...[all.previousCut, all.nextCut, all.start, all.end, all.selectNothing],
    ...[all.zoomIn, all.zoomOut, all.fit],
  ];
}

const NOTHING = "Select a clip first.";
const NO_CLIP = "Go to a clip first, with Tab and the arrow keys.";

/** Why the selected clips cannot be changed. Some of them being locked is no reason. */
function cannotChange(editor: Editor): string | null {
  const clips = act.chosen(editor);
  if (!clips.length) return NOTHING;
  return clips.every((c) => c.track.locked) ? act.whyLocked(clips[0]!.track) : null;
}

export const hasSound = (editor: Editor, clip: Clip) =>
  isSourced(clip) &&
  (clip.type === "audio" || !!editor.getState().doc.assets[clip.assetId]?.hasAudio);

export function timelineActions(editor: Editor) {
  const doc = () => editor.getState().doc;
  const seek = (ms: number) => playback.getState().seek(ms);
  const step = (frames: number) => {
    playback.getState().pause();
    const { fps } = doc().canvas;
    const at = Math.round((playback.getState().timeMs * fps) / 1000) + frames;
    seek(snapToFrame((at * 1000) / fps, doc().canvas));
  };
  const zoom = (by: number) =>
    zoomTo(doc(), view.getState().pxPerMs * by, undefined, playback.getState().timeMs);

  const change = () => cannotChange(editor);
  // With nothing selected, Delete closes the gap under the playhead.
  const remove = () => (act.mainGap(editor) ? null : change());
  const select = () => !editor.getState().selection.length && NOTHING;
  const withSound = () =>
    change() ??
    (act.chosen(editor).some((c) => hasSound(editor, c.clip)) ? null : "Select a clip with sound.");
  const move = (short: string, run: () => void, blocked: () => string | false | null) =>
    action(`Move ${short.charAt(0).toLowerCase()}${short.slice(1)}`, run, {
      short,
      blocked: () => change() || blocked(),
    });
  const nudgeFrame = (short: string, direction: 1 | -1) => {
    const by = () => (direction * 1000) / doc().canvas.fps;
    return move(
      short,
      () => {
        // A key runs this even when it is blocked.
        const why = change() || act.cannotNudge(editor, by());
        if (why) editor.getState().say(why);
        else act.nudge(editor, by());
      },
      () => act.cannotNudge(editor, by()),
    );
  };
  const onClip = (label: string, key: string) =>
    action(label, () => editor.getState().say(NO_CLIP), { keys: [key], blocked: () => NO_CLIP });
  const oneClip = () => {
    const clips = act.chosen(editor);
    return clips.length === 1 ? clips[0]!.clip : null;
  };

  return {
    play: action("Play or pause", () => playback.getState().toggle(), { keys: ["space"] }),
    frameBack: action("Back one frame", () => step(-1), { keys: ["left"] }),
    frameForward: action("Forward one frame", () => step(1), { keys: ["right"] }),
    framesBack: action("Back ten frames", () => step(-10), { keys: ["shift+left"] }),
    framesForward: action("Forward ten frames", () => step(10), { keys: ["shift+right"] }),
    previousCut: action("Previous cut", () => act.jumpToCut(editor, -1), {
      keys: ["up"],
      blocked: () => act.nextCut(editor, -1) === null && "There is no cut before the playhead.",
    }),
    nextCut: action("Next cut", () => act.jumpToCut(editor, 1), {
      keys: ["down"],
      blocked: () => act.nextCut(editor, 1) === null && "There is no cut after the playhead.",
    }),
    start: action("Go to the start", () => seek(0), { keys: ["home"] }),
    end: action("Go to the end", () => seek(projectDurationMs(doc())), { keys: ["end"] }),
    text: action("Add text at playhead", () => act.addText(editor), { keys: ["t"] }),
    split: action("Split at playhead", () => act.split(editor), {
      keys: ["s", "mod+b"],
      blocked: () => act.cannotSplit(editor),
    }),
    trimStart: action("Trim start to playhead", () => act.trimToPlayhead(editor, "start"), {
      keys: ["q"],
      blocked: () => act.cannotTrim(editor),
    }),
    trimEnd: action("Trim end to playhead", () => act.trimToPlayhead(editor, "end"), {
      keys: ["w"],
      blocked: () => act.cannotTrim(editor),
    }),
    remove: action("Delete", () => act.remove(editor), {
      keys: ["delete", "backspace"],
      danger: true,
      blocked: remove,
    }),
    removeOther: {
      ...action("", () => act.remove(editor, true)),
      get label() {
        const main = act.chosen(editor)[0]?.track.role === "main";
        return main && act.closesGaps() ? "Delete and leave gap" : "Delete and close gap";
      },
      keys: ["shift+delete", "shift+backspace"],
      danger: true,
      blocked: remove,
    } as Action,
    copy: action("Copy", () => act.copy(editor), { keys: ["mod+c"], blocked: select }),
    cut: action("Cut", () => act.cut(editor), { keys: ["mod+x"], blocked: change }),
    paste: action("Paste", () => act.paste(editor), {
      keys: ["mod+v"],
      blocked: () => !act.hasCopied() && "Copy a clip first.",
      // The library takes files and links that are pasted.
      passes: () => !act.hasCopied(),
    }),
    duplicate: action("Duplicate", () => act.duplicate(editor), {
      keys: ["mod+d"],
      blocked: select,
    }),
    selectAll: action("Select all", () => act.selectAll(editor), { keys: ["mod+a"] }),
    selectOnwards: action("Select everything from here on", () => act.selectOnwards(editor), {
      keys: ["shift+a"],
    }),
    selectNothing: action("Select nothing", () => editor.getState().select([]), {
      keys: ["escape"],
      blocked: () => !editor.getState().selection.length && "Nothing is selected.",
    }),
    mute: {
      ...action("", () => act.toggleMute(editor)),
      get label() {
        const clips = act.chosen(editor).filter((c) => isSourced(c.clip));
        const muted = clips.length > 0 && clips.every((c) => isSourced(c.clip) && c.clip.muted);
        return muted ? "Unmute clip" : "Mute clip";
      },
      keys: ["shift+m"],
      blocked: withSound,
    } as Action,
    fades: action("Fade in and out", () => act.addFades(editor), { blocked: withSound }),
    detach: action("Detach audio", () => act.detach(editor, oneClip()!.id), {
      blocked: () => {
        const clip = oneClip();
        if (clip?.type !== "video" || !hasSound(editor, clip))
          return "Select one video with sound.";
        return change() ?? (clip.muted ? "Unmute the clip first." : null);
      },
    }),
    marker: action("Add marker", () => act.addMarker(editor), {
      keys: ["m"],
      blocked: () => act.cannotMark(editor),
    }),
    comment: action(
      "Add comment",
      () => {
        playback.getState().pause();
        view.setState({ comment: act.playheadFrame(doc()) });
      },
      { keys: ["c"] },
    ),
    snapping: action(
      "Snapping on or off",
      () => view.setState((s) => ({ snapping: !s.snapping })),
      { keys: ["n"], checked: () => view.getState().snapping },
    ),
    closeGaps: action(
      "Close gaps on or off",
      () => view.setState((s) => ({ closeGaps: !s.closeGaps })),
      { keys: ["p"], checked: () => view.getState().closeGaps },
    ),
    zoomIn: action("Zoom in", () => zoom(ZOOM_STEP), { keys: ["="] }),
    zoomOut: action("Zoom out", () => zoom(1 / ZOOM_STEP), { keys: ["-"] }),
    fit: action("Zoom to fit", () => zoomToFit(doc()), { keys: ["shift+z"] }),
    // `gridKey` does the work of these three. They come after `text`, so that T adds text when no
    // clip has the focus.
    onClip: [
      onClip("Move the clip you are on", "g"),
      onClip("Trim the clip you are on", "t"),
      onClip("Open the menu of the clip you are on", "shift+f10"),
    ],
    frameEarlier: { ...nudgeFrame("One frame earlier", -1), keys: [","] },
    frameLater: { ...nudgeFrame("One frame later", 1), keys: ["."] },
    moves: [
      move(
        "Earlier",
        () => act.nudge(editor, -1000),
        () => !act.nudgeBy(editor, -1000) && "It is already first.",
      ),
      move(
        "Later",
        () => act.nudge(editor, 1000),
        () => !act.nudgeBy(editor, 1000) && "It is already last.",
      ),
      move(
        "To playhead",
        () => act.moveToPlayhead(editor),
        () => null,
      ),
      move(
        "One track up",
        () => act.changeTrack(editor, -1),
        () => !act.trackBeside(editor, -1) && "There is no track above that can hold it.",
      ),
      move(
        "One track down",
        () => act.changeTrack(editor, 1),
        () => !act.trackBeside(editor, 1) && "There is no track below that can hold it.",
      ),
    ],
    speeds: SPEEDS.map((speed) =>
      action(`Speed ${speed}x`, () => act.changeSpeed(editor, speed), {
        short: `${speed}x`,
        blocked: () =>
          change() ??
          (act.chosen(editor).some((c) => isSourced(c.clip)) ? null : "Select a video or a sound."),
        checked: () => {
          const [first] = act.chosen(editor);
          return !!first && isSourced(first.clip) && first.clip.speed === speed;
        },
      }),
    ),
    transitions: transitionActions(editor, () => oneClip()?.id),
    addTracks: addTrackActions(editor),
  };
}

const TRANSITION_NAMES: Record<TransitionType, string> = {
  crossfade: "Crossfade",
  fadeBlack: "Fade through black",
  fadeWhite: "Fade through white",
  slideLeft: "Slide left",
  slideRight: "Slide right",
  slideUp: "Slide up",
  slideDown: "Slide down",
  wipe: "Wipe",
  zoom: "Zoom",
  blur: "Blur",
  iris: "Opening circle",
  dots: "Growing dots",
  ink: "Spreading ink",
};
export const TRANSITIONS = TransitionType.options.length + 1;
const LENGTHS = [250, 500, 1000, 2000];

/** How a clip begins: none, each kind, then the lengths. */
export function transitionActions(editor: Editor, clipId: () => string | undefined): Action[] {
  const found = () => {
    const at = findClip(editor.getState().doc, clipId() ?? "");
    return at && at.clip.type !== "audio" && at.clip.type !== "caption"
      ? { clip: at.clip, track: at.track }
      : null;
  };
  const now = () => found()?.clip.transitionIn;
  const most = () => Math.min(5000, found()?.clip.durationMs ?? 0);
  const blocked = () => {
    const at = found();
    if (!at) return "Select one video, picture, or title.";
    return at.track.locked ? act.whyLocked(at.track) : null;
  };
  const set = (type: TransitionType | null, ms = now()?.durationMs ?? 500) => {
    const durationMs = Math.max(50, Math.min(most(), ms));
    act.setTransition(editor, clipId()!, type && { type, durationMs });
  };
  return [
    action("No transition", () => set(null), {
      short: "None",
      blocked,
      checked: () => !!found() && !now(),
    }),
    ...TransitionType.options.map((type) =>
      action(`Transition: ${TRANSITION_NAMES[type]}`, () => set(type), {
        short: TRANSITION_NAMES[type],
        blocked,
        checked: () => now()?.type === type,
      }),
    ),
    ...LENGTHS.map((ms) =>
      action(`Transition length ${ms / 1000} s`, () => set(now()!.type, ms), {
        short: `${ms / 1000} s`,
        blocked: () =>
          blocked() ||
          (!now() && "Choose a transition first.") ||
          (ms > most() && "The clip is too short."),
        checked: () => now()?.durationMs === ms,
      }),
    ),
  ];
}

const NEW_TRACKS: [name: string, role: TrackRole][] = [
  ["Pictures and text", "overlay"],
  ["Voice", "voice"],
  ["Music", "music"],
  ["Sound effects", "sfx"],
];

export function addTrackActions(editor: Editor): Action[] {
  const add = (role: TrackRole) => {
    const { doc, commit } = editor.getState();
    const { id, op } = newTrack(doc, role);
    if (!commit("Add track", [op])) return;
    requestAnimationFrame(() =>
      document.querySelector(`[data-track="${id}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };
  return NEW_TRACKS.map(([short, role]) =>
    action(`Add track: ${short.toLowerCase()}`, () => add(role), { short }),
  );
}

type Patch = Extract<OpInput, { type: "track.update" }>["patch"];

export function trackActions(editor: Editor, track: Track) {
  const { id, name, kind, role, locked } = track;
  const { doc, commit } = editor.getState();
  const flip = (on: boolean, turnOff: string, turnOn: string, patch: Patch): Action => {
    const verb = on ? turnOff : turnOn;
    return {
      label: `${verb} ${name}`,
      group: "Tracks",
      run: () => void commit(verb, [{ type: "track.update", trackId: id, patch }]),
    };
  };
  const at = doc.tracks.findIndex((t) => t.id === id);
  const move = (where: "up" | "down"): Action => {
    // Later visual tracks are drawn higher up; later sound tracks lower down.
    const index = (kind === "visual") === (where === "up") ? at + 1 : at - 1;
    return {
      label: `Move ${name} ${where}`,
      short: `Move ${where}`,
      group: "Tracks",
      run: () => void commit("Move track", [{ type: "track.move", trackId: id, index }]),
      blocked: () =>
        doc.tracks[index]?.kind !== kind &&
        `There is no track of its kind ${where === "up" ? "above" : "below"} it.`,
    };
  };
  return {
    ...(role !== "captions" && {
      mute: flip(!track.muted, "Mute", "Unmute", { muted: !track.muted }),
    }),
    ...(kind === "visual" && {
      hide: flip(!track.hidden, "Hide", "Show", { hidden: !track.hidden }),
    }),
    lock: flip(!locked, "Lock", "Unlock", { locked: !locked }),
    up: move("up"),
    down: move("down"),
    remove: {
      label: `Delete track ${name}`,
      short: track.clips.length > 0 ? "Delete track and its clips" : "Delete track",
      group: "Tracks",
      danger: true,
      run: () => void commit("Delete track", [{ type: "track.remove", trackId: id }]),
      blocked: () =>
        role === "main"
          ? "The main track always stays."
          : locked && `${name} is locked. Unlock it first.`,
    } as Action,
  };
}
