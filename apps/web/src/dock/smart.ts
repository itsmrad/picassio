import { type AssetRef, findClip, type ProjectDoc } from "@picassio/core";
import { create } from "zustand";
import type { Editor } from "../editor/store.ts";
import { whyLocked } from "../timeline/commands.ts";
import { type MenuEntry, menuItem } from "../ui/menu.tsx";
import type { Action } from "../ui/shortcuts.ts";
import type { Asset } from "./assets.ts";
import { openTab, useDock } from "./open.ts";
import { type Found, speaks } from "./transcript.ts";

/** Whether the voice in a clip can be cleaned. Sounds count only on a voice track. */
export const hasVoice = (doc: ProjectDoc, found: Found) =>
  speaks(doc, found) && (found.clip.type === "video" || found.track.role === "voice");

export const hasPicture = ({ clip }: Found) => clip.type === "video" || clip.type === "image";

/** Whether a video is long enough to look for its best moments. The server has the same limit. */
export const isLongTalk = ({
  kind,
  durationMs,
  hasAudio,
}: Pick<AssetRef, "kind" | "durationMs" | "hasAudio">) =>
  kind === "video" && (durationMs ?? 0) >= 60_000 && hasAudio !== false;

/** The first long video among these clips. */
export const longTalk = (doc: ProjectDoc, found: Found[]) =>
  found
    .map(({ clip }) => "assetId" in clip && doc.assets[clip.assetId])
    .find((asset): asset is AssetRef => !!asset && isLongTalk(asset));

/**
 * Edits that take one press. `fits` says whether one is offered for what is selected, and `needs`
 * what to select when it is not.
 */
export const SMART = {
  tidy: {
    title: "Clean up and caption",
    needs: "Select a clip where someone talks.",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => speaks(doc, f)),
  },
  reframe: {
    title: "Reframe",
    needs: "Select a video or picture on the main track.",
    fits: (_: ProjectDoc, found: Found[]) =>
      found.some((f) => f.track.role === "main" && !f.track.hidden && hasPicture(f)),
  },
  cleanVoice: {
    title: "Clean voice",
    needs: "Select a clip with a voice.",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => hasVoice(doc, f)),
  },
  cutOut: {
    title: "Remove background",
    needs: "Select a video or picture of a person.",
    fits: (_: ProjectDoc, found: Found[]) => found.some(hasPicture),
  },
  cut: {
    title: "Cut pauses and filler words",
    needs: "Select a clip where someone talks.",
    fits: (doc: ProjectDoc, found: Found[]) => found.some((f) => speaks(doc, f)),
  },
  moments: {
    title: "Find the best moments",
    needs: "Select a video over a minute long, with speech.",
    fits: (doc: ProjectDoc, found: Found[]) => !!longTalk(doc, found),
  },
};

/** Whether a file is a copy that this edit made, or was made from one. */
export function madeBy(files: Asset[], assetId: string, edit: "cleanVoice" | "cutOut"): boolean {
  const copy = files.find((file) => file.id === assetId)?.copyOf;
  return !!copy && (copy.edit === edit || madeBy(files, copy.assetId, edit));
}

export type SmartName = keyof typeof SMART;
const NAMES = Object.keys(SMART) as SmartName[];

/**
 * The clips to clean up and caption as soon as their words are written down.
 * shortcut: a reload forgets this, and one more press finishes it for free. Make it a job on the
 * server when people close the page while they wait.
 */
export const useTidy = create<{ asked: { projectId: string; clipIds: string[] } | null }>(() => ({
  asked: null,
}));

/** An edit is not started from a menu, so that its options are seen first. */
export const smartActions = (editor: Editor): Action[] =>
  NAMES.map((name) => ({
    label: SMART[name].title,
    group: "Smart edits",
    run: () => {
      // Its button only takes the focus when nothing has it. Ctrl+K has just given it back.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      openTab("inspect");
      useDock.setState({ wanted: name, cutting: null });
    },
    blocked: () => {
      const { doc, selection } = editor.getState();
      const found = selection.flatMap((id) => findClip(doc, id) ?? []);
      const locked = found.find((f) => f.track.locked);
      // Looking for moments changes nothing here.
      return locked && name !== "moments"
        ? whyLocked(locked.track)
        : !SMART[name].fits(doc, found) && SMART[name].needs;
    },
  }));

/** For the clip's menu. */
export function smartMenu(editor: Editor): MenuEntry {
  const items = smartActions(editor)
    .filter((action) => !action.blocked?.())
    .map((action) => ({ ...menuItem(action), movesFocus: true }));
  return items.length > 0 && { label: "Smart edits", items };
}
