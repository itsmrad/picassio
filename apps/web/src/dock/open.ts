import { create } from "zustand";
import type { SmartName } from "./smart.ts";

export const TABS = ["inspect", "library", "captions", "graphics", "generate"] as const;
export type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

interface DockState {
  tab: Tab;
  /** A text clip that was just added. Its text field takes focus as soon as it is there. */
  typing: string | null;
  /** A smart edit asked for elsewhere. Its button takes focus as soon as it is there. */
  wanted: SmartName | null;
  /** The clips whose parts to cut are being chosen, as `selection.join()`. */
  cutting: string | null;
}
export const useDock = create<DockState>()(() => ({
  tab: TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library",
  typing: null,
  wanted: null,
  cutting: null,
}));

export function openTab(tab: Tab) {
  localStorage.setItem(KEY, tab);
  useDock.setState({ tab });
}

/** Shows the text of a clip, ready to type over. Select the clip as well. */
export function typeInto(clipId: string) {
  openTab("inspect");
  useDock.setState({ typing: clipId });
}
