import type { AssetRef } from "@picassio/core";
import { create } from "zustand";
import type { SmartName } from "./smart.ts";

export const TABS = [
  "chat",
  "timeline",
  "inspect",
  "library",
  "captions",
  "graphics",
  "generate",
] as const;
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
  /** The long video whose best moments are being chosen. */
  moments: Pick<AssetRef, "id" | "name"> | null;
}
const lastTab = () => TABS.find((t) => t === localStorage.getItem(KEY)) ?? "library";
export const useDock = create<DockState>()(() => ({
  tab: lastTab(),
  typing: null,
  wanted: null,
  cutting: null,
  moments: null,
}));

/** The start page opened this project to write what its video is about. */
export const startsWithBrief = () => history.state?.brief === true;

/** A page that starts a video opens the project at this address, to show the work. */
export const VIDEO_WORK = "#video";
export const showsVideoWork = () => location.hash === VIDEO_WORK;

/** For a project that opens. One without clips starts where they come from. */
export const startDock = (empty: boolean) =>
  useDock.setState({
    tab: showsVideoWork() ? "chat" : !empty ? lastTab() : startsWithBrief() ? "chat" : "library",
    moments: null,
  });

export function openTab(tab: Tab) {
  localStorage.setItem(KEY, tab);
  useDock.setState({ tab });
}

/** Shows the text of a clip, ready to type over. Select the clip as well. */
export function typeInto(clipId: string) {
  openTab("inspect");
  useDock.setState({ typing: clipId });
}
