import { clipEnd, findClip, isSourced, TransitionType } from "@picassio/core";
import { playback } from "../editor/playback.ts";
import type { Editor } from "../editor/store.ts";
import type { MenuEntry } from "../ui/menu.tsx";
import * as act from "./commands.ts";
import { zoomToFit } from "./view.ts";

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];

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
};
const LENGTHS = [250, 500, 1000, 2000];

/**
 * What a right-click offers for the selected clips, or for an empty place on a track when nothing
 * is selected.
 */
export function clipMenu(editor: Editor, trackId?: string): MenuEntry[] {
  const { doc, selection } = editor.getState();
  const found = selection[0] ? findClip(doc, selection[0]) : null;
  const gap: MenuEntry[] =
    trackId && act.inGap(doc, trackId)
      ? [{ label: "Close this gap", onSelect: () => act.closeGap(editor, trackId) }, "separator"]
      : [];
  const empty: MenuEntry[] = [
    ...gap,
    {
      label: "Paste",
      shortcut: "mod+v",
      onSelect: () => act.paste(editor),
      disabled: !act.hasCopied(),
    },
    { label: "Add marker", shortcut: "m", onSelect: () => act.addMarker(editor) },
    { label: "Select all", shortcut: "mod+a", onSelect: () => act.selectAll(editor) },
    "separator",
    { label: "Zoom to fit", shortcut: "shift+z", onSelect: () => zoomToFit(doc) },
  ];
  if (!found) return empty;

  const { clip, track } = found;
  const now = playback.getState().timeMs;
  const under = now > clip.startMs && now < clipEnd(clip);
  const one = selection.length === 1;
  const sounds = isSourced(clip) && (clip.type === "audio" || doc.assets[clip.assetId]?.hasAudio);
  const entries: MenuEntry[] = [
    {
      label: "Split at playhead",
      shortcut: "s",
      onSelect: () => act.split(editor),
      disabled: !under,
    },
    {
      label: "Trim start to playhead",
      shortcut: "q",
      onSelect: () => act.trimToPlayhead(editor, "start"),
      disabled: !under,
    },
    {
      label: "Trim end to playhead",
      shortcut: "w",
      onSelect: () => act.trimToPlayhead(editor, "end"),
      disabled: !under,
    },
    "separator",
    { label: "Copy", shortcut: "mod+c", onSelect: () => act.copy(editor) },
    { label: "Cut", shortcut: "mod+x", onSelect: () => act.cut(editor) },
    {
      label: "Paste",
      shortcut: "mod+v",
      onSelect: () => act.paste(editor),
      disabled: !act.hasCopied(),
    },
    { label: "Duplicate", shortcut: "mod+d", onSelect: () => act.duplicate(editor) },
    {
      label: "Select everything from here on",
      shortcut: "shift+a",
      onSelect: () => act.selectOnwards(editor),
    },
    "separator",
    {
      label: "Move",
      items: [
        { label: "Earlier", onSelect: () => act.nudge(editor, -1000) },
        { label: "Later", onSelect: () => act.nudge(editor, 1000) },
        { label: "To playhead", onSelect: () => act.moveToPlayhead(editor) },
        { label: "One track up", onSelect: () => act.changeTrack(editor, -1) },
        { label: "One track down", onSelect: () => act.changeTrack(editor, 1) },
      ],
    },
  ];
  if (isSourced(clip)) {
    entries.push({
      label: "Speed",
      items: SPEEDS.map((speed) => ({
        label: `${speed}x`,
        checked: clip.speed === speed,
        onSelect: () => act.changeSpeed(editor, speed),
      })),
    });
  }
  if (sounds) {
    entries.push(
      {
        label: clip.muted ? "Unmute" : "Mute",
        shortcut: "shift+m",
        onSelect: () => act.toggleMute(editor),
      },
      {
        label: "Fade in and out",
        onSelect: () => act.addFades(editor),
      },
    );
  }
  if (sounds && clip.type === "video" && one) {
    entries.push({
      label: "Detach audio",
      onSelect: () => act.detach(editor, clip.id),
      disabled: clip.muted,
    });
  }
  if (clip.type !== "audio" && clip.type !== "caption" && one) {
    entries.push({ label: "Transition in", items: transitionMenu(editor, clip.id) });
  }
  const main = track.role === "main";
  entries.push(
    "separator",
    { label: "Delete", shortcut: "delete", danger: true, onSelect: () => act.remove(editor) },
    {
      label: main && act.closesGaps() ? "Delete and leave gap" : "Delete and close gap",
      shortcut: "shift+delete",
      danger: true,
      onSelect: () => act.remove(editor, true),
    },
  );
  return entries;
}

export function transitionMenu(editor: Editor, clipId: string): MenuEntry[] {
  const found = findClip(editor.getState().doc, clipId);
  if (!found || found.clip.type === "audio" || found.clip.type === "caption") return [];
  const now = found.clip.transitionIn;
  const most = Math.min(5000, found.clip.durationMs);
  const durationMs = Math.max(50, Math.min(most, now?.durationMs ?? 500));
  return [
    {
      label: "None",
      checked: !now,
      onSelect: () => act.setTransition(editor, clipId, null),
    },
    ...TransitionType.options.map((type) => ({
      label: TRANSITION_NAMES[type],
      checked: now?.type === type,
      onSelect: () => act.setTransition(editor, clipId, { type, durationMs }),
    })),
    "separator",
    {
      label: "Length",
      items: LENGTHS.map((ms) => ({
        label: `${ms / 1000} s`,
        checked: now?.durationMs === ms,
        disabled: !now || ms > most,
        onSelect: () => act.setTransition(editor, clipId, { type: now!.type, durationMs: ms }),
      })),
    },
  ];
}
