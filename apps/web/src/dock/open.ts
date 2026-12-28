import type { AssetRef } from "@picassio/core";
import { create } from "zustand";
import { drafts } from "../chat/drafts.ts";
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
/** The chat is what the person came for: the brief is in it, or their first words wait there. */
export const startsInChat = (projectId: string) => startsWithBrief() || drafts.isFirst(projectId);

/** For a project that opens. One without clips starts where they come from. */
export const startDock = (projectId: string, empty: boolean) =>
  useDock.setState({
    tab: !empty ? lastTab() : startsInChat(projectId) ? "chat" : "library",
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
