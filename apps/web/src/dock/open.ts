import { create } from "zustand";

export const TABS = ["inspect", "library", "captions", "graphics", "generate"] as const;
export type Tab = (typeof TABS)[number];
const KEY = "picassio.dock";

interface DockState {
  tab: Tab;
  /** A text clip that was just added. Its text field takes focus as soon as it is there. */
  typing: string | null;
}
const lastTab = () => TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library";
export const useDock = create<DockState>()(() => ({
  tab: lastTab(),
  typing: null,
}));

/** For a project that opens. One without clips starts where they come from. */
export const startDock = (empty: boolean) =>
  useDock.setState({ tab: empty ? "library" : lastTab() });

export function openTab(tab: Tab) {
  localStorage.setItem(KEY, tab);
  useDock.setState({ tab });
}

/** Shows the text of a clip, ready to type over. Select the clip as well. */
export function typeInto(clipId: string) {
  openTab("inspect");
  useDock.setState({ typing: clipId });
}
