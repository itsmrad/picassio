import { findClip, type ProjectDoc } from "@picassio/core";
import { create } from "zustand";
import type { Editor } from "../editor/store.ts";
import type { MenuEntry } from "../ui/menu.tsx";
import { type Found, speaks } from "./transcript.ts";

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
  cut: {
    title: "Cut pauses and filler words",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => speaks(doc, f)),
  },
};
export type SmartName = keyof typeof SMART;
const NAMES = Object.keys(SMART) as SmartName[];

export const TABS = ["inspect", "library", "captions", "graphics", "generate"] as const;
export type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

interface DockState {
  tab: Tab;
  /** The edit whose button gets the focus as soon as it is there. */
  wanted: SmartName | null;
  /** The clips whose parts to cut are being chosen, as `selection.join()`. */
  cutting: string | null;
}
export const useDock = create<DockState>(() => ({
  tab: TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library",
  wanted: null,
  cutting: null,
}));

export function openTab(tab: Tab) {
  localStorage.setItem(KEY, tab);
  useDock.setState({ tab });
}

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
