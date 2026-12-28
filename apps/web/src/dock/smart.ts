import { findClip, type ProjectDoc } from "@picassio/core";
import type { Editor } from "../editor/store.ts";
import type { MenuEntry } from "../ui/menu.tsx";
import { openTab, useDock } from "./open.ts";
import { type Found, speaks } from "./transcript.ts";

/** Whether the voice in a clip can be cleaned. Sounds count only on a voice track. */
export const hasVoice = (doc: ProjectDoc, found: Found) =>
  speaks(doc, found) && (found.clip.type === "video" || found.track.role === "voice");

/** Edits that take one press. `fits` says whether one is offered for what is selected. */
export const SMART = {
  reframe: {
    title: "Reframe",
    fits: (_: ProjectDoc, found: Found[]) =>
      found.some(
        ({ track, clip }) =>
          track.role === "main" &&
          !track.hidden &&
          (clip.type === "video" || clip.type === "image"),
      ),
  },
  cleanVoice: {
    title: "Clean voice",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => hasVoice(doc, f)),
  },
  cut: {
    title: "Cut pauses and filler words",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => speaks(doc, f)),
  },
};
export type SmartName = keyof typeof SMART;
const NAMES = Object.keys(SMART) as SmartName[];

/** For the clip's menu. An edit is not started from there, so that its options are seen first. */
export function smartMenu(editor: Editor): MenuEntry {
  const { doc, selection } = editor.getState();
  const found = selection.flatMap((id) => findClip(doc, id) ?? []);
  if (found.some((f) => f.track.locked)) return null;
  const items = NAMES.filter((name) => SMART[name].fits(doc, found)).map((name) => ({
    label: SMART[name].title,
    movesFocus: true,
    onSelect: () => {
      openTab("inspect");
      useDock.setState({ wanted: name, cutting: null });
    },
  }));
  return items.length > 0 && { label: "Smart edits", items };
}
