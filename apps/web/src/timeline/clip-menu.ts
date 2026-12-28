import { findClip, isSourced } from "@picassio/core";
import { smartMenu } from "../dock/smart.ts";
import type { Editor } from "../editor/store.ts";
import { type MenuEntry, menuItem } from "../ui/menu.tsx";
import type { Action } from "../ui/shortcuts.ts";
import { hasSound, TRANSITIONS, timelineActions, transitionActions } from "./actions.ts";
import { canSplitChosen, closeGap, inGap } from "./commands.ts";

/**
 * What a right-click offers for the selected clips, or for an empty place on a track when nothing
 * is selected.
 */
export function clipMenu(editor: Editor, trackId?: string): MenuEntry[] {
  const { doc, selection } = editor.getState();
  const found = selection[0] ? findClip(doc, selection[0]) : null;
  const can = timelineActions(editor);
  if (!found) {
    const gap: MenuEntry[] =
      trackId && inGap(doc, trackId)
        ? [{ label: "Close this gap", onSelect: () => closeGap(editor, trackId) }, "separator"]
        : [];
    const [paste, marker, all] = [can.paste, can.marker, can.selectAll].map(menuItem);
    return [...gap, paste, marker, all, "separator", menuItem(can.fit)];
  }

  const { clip } = found;
  const one = selection.length === 1;
  const sounds = hasSound(editor, clip);
  const locked = can.remove.blocked?.();
  // The keys take the clip under the playhead instead. Here it is about the clips clicked on.
  const under = canSplitChosen(editor);
  const atPlayhead = [can.split, can.trimStart, can.trimEnd].map((action) => ({
    ...menuItem(action),
    ...(!under && { disabled: true }),
  }));
  return [
    locked ? { heading: locked } : null,
    ...atPlayhead,
    "separator",
    ...[can.copy, can.cut, can.paste, can.duplicate, can.selectOnwards].map(menuItem),
    "separator",
    { label: "Move", items: can.moves.map(menuItem) },
    isSourced(clip) && { label: "Speed", items: can.speeds.map(menuItem) },
    ...(sounds ? [can.mute, can.fades].map(menuItem) : []),
    sounds && clip.type === "video" && one && menuItem(can.detach),
    clip.type !== "audio" &&
      clip.type !== "caption" &&
      one && { label: "Transition in", items: transitionItems(can.transitions) },
    smartMenu(editor),
    "separator",
    menuItem(can.remove),
    menuItem(can.removeOther),
  ];
}

const transitionItems = (actions: Action[]): MenuEntry[] => [
  ...actions.slice(0, TRANSITIONS).map(menuItem),
  "separator",
  { label: "Length", items: actions.slice(TRANSITIONS).map(menuItem) },
];

export const transitionMenu = (editor: Editor, clipId: string) =>
  transitionItems(transitionActions(editor, () => clipId));
