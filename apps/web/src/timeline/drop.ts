import type { AssetRef } from "@picassio/core";
import { type DragEvent, useRef } from "react";
import { fitIn } from "../dock/fit.ts";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { rowAt, rowTops, timeAt } from "./drag.ts";
import { mainTrack, nearestCut, placeAsset } from "./edit.ts";
import { createSnapper } from "./snap.ts";
import { endDrag, TOP_PX, view } from "./view.ts";

/** Set on a drag from the library. The data is `{ assetId }` as JSON. */
export const ASSET_DRAG_TYPE = "application/x-picassio-asset";

export interface DropPlace {
  trackId: string | null;
  ms: number;
}

/** Adds media at a place on the timeline and selects it. */
export async function addAsset(editor: Editor, assetId: string, place: DropPlace) {
  const { say } = editor.getState();
  let asset: AssetRef | undefined = editor.getState().doc.assets[assetId];
  if (!asset) {
    try {
      const found = await read(api.assets[":id"].$get({ param: { id: assetId } }));
      if (found.status !== "ready") return say(`${found.name} is still being prepared.`);
      const { id, kind, name, durationMs, width, height, hasAudio } = found;
      asset = { id, kind, name, durationMs, width, height, hasAudio };
    } catch (error) {
      return say((error as Error).message, "error");
    }
  }
  const { doc, commit, select } = editor.getState();
  const placed = placeAsset(doc, asset, { ...place, closeGaps: view.getState().closeGaps });
  const { ops, notice } = fitIn(doc, asset, placed.ops);
  if (!commit(`Add ${asset.name}`.slice(0, 200), ops)) return;
  select(placed.ids);
  if (notice) say(notice);
}

/** Dropping media from the library. The line shows where it will start. */
export function useDrop(scroller: React.RefObject<HTMLDivElement | null>) {
  const editor = useEditorStore();
  const snap = useRef<ReturnType<typeof createSnapper> | null>(null);

  const placeOf = (e: DragEvent): DropPlace => {
    const { doc } = editor.getState();
    const element = scroller.current!;
    const top = element.getBoundingClientRect().top + TOP_PX;
    const row = rowAt(rowTops(doc), e.clientY - top + element.scrollTop);
    const ms = Math.max(0, timeAt(element, e.clientX));
    const { snapping, closeGaps, pxPerMs } = view.getState();
    if (closeGaps && row && row.track === mainTrack(doc)) {
      return { trackId: row.track.id, ms: nearestCut(row.track, ms) };
    }
    snap.current ??= createSnapper(doc, new Set(), playback.getState().timeMs);
    const { lineMs } = snap.current([ms], pxPerMs, snapping !== e.altKey);
    return { trackId: row?.track.id ?? null, ms: lineMs ?? ms };
  };
  const stop = () => {
    snap.current = null;
    endDrag();
  };

  return {
    onDragOver(e: DragEvent) {
      if (!e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      view.setState({ snapMs: placeOf(e).ms });
    },
    onDragLeave(e: DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) stop();
    },
    onDrop(e: DragEvent) {
      const data = e.dataTransfer.getData(ASSET_DRAG_TYPE);
      if (!data) return;
      e.preventDefault();
      const place = placeOf(e);
      stop();
      void addAsset(editor, JSON.parse(data).assetId, place);
    },
  };
}
