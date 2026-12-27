import { type AssetKind, type AssetRef, clipEnd, findClip } from "@picassio/core";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useEffect, useRef } from "react";
import { whenReady } from "../dock/assets.ts";
import { fitIn } from "../dock/fit.ts";
import { addFiles, mediaType } from "../dock/uploads.ts";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { rowAt, rowTops, timeAt } from "./drag.ts";
import { accepts, mainTrack, nearestCut, placeAsset } from "./edit.ts";
import { createSnapper } from "./snap.ts";
import { type Arriving, endDrag, TOP_PX, view } from "./view.ts";

/** Set on a drag from the library. The data is `{ assetId }` as JSON. */
export const ASSET_DRAG_TYPE = "application/x-picassio-asset";

export interface DropPlace {
  trackId: string | null;
  ms: number;
}

/** Adds media at a place on the timeline and selects it. Returns the end of the new clip. */
export async function addAsset(
  editor: Editor,
  assetId: string,
  place: DropPlace,
): Promise<number | undefined> {
  const { say } = editor.getState();
  let asset: AssetRef | undefined = editor.getState().doc.assets[assetId];
  if (!asset) {
    try {
      const found = await read(api.assets[":id"].$get({ param: { id: assetId } }));
      if (found.status !== "ready") {
        say(`${found.name} is still being prepared.`);
        return;
      }
      const { id, kind, name, durationMs, width, height, hasAudio } = found;
      asset = { id, kind, name, durationMs, width, height, hasAudio };
    } catch (error) {
      say((error as Error).message, "error");
      return;
    }
  }
  const { doc, commit, select } = editor.getState();
  const placed = placeAsset(doc, asset, { ...place, closeGaps: view.getState().closeGaps });
  const { ops, notice } = fitIn(doc, asset, placed.ops);
  if (!commit(`Add ${asset.name}`.slice(0, 200), ops)) return;
  select(placed.ids);
  if (notice) say(notice);
  const added = findClip(editor.getState().doc, placed.ids[0]!);
  return added ? clipEnd(added.clip) : undefined;
}

/**
 * Uploads files dropped from the computer and adds each one where it was dropped, in their order:
 * pictures one after another, sound from the same moment on.
 */
async function addDropped(
  editor: Editor,
  queries: QueryClient,
  dropped: File[],
  place: DropPlace,
  signal: AbortSignal,
) {
  const { projectId, doc } = editor.getState();
  const started: Arriving[] = [];
  const hovered = doc.tracks.find((t) => t.id === place.trackId);
  const problems = await addFiles(dropped, projectId, (assetId, file) => {
    const kind = mediaType(file)!.split("/")[0] as AssetKind;
    // How long it is shows only once it is here. Until then a guess is good enough for the row.
    const track =
      hovered && accepts(hovered, kind)
        ? hovered
        : doc.tracks.find((t) => t.role === (kind === "audio" ? "music" : "main"));
    const arriving = { assetId, name: file.name, trackId: track?.id ?? "", ms: place.ms };
    started.push(arriving);
    view.setState((s) => ({ arriving: [...s.arriving, arriving] }));
  });
  if (problems.length) editor.getState().say(problems.join(" "), "error");

  let { ms } = place;
  for (const { assetId, name } of started) {
    const asset = await whenReady(queries, projectId, assetId, signal);
    if (signal.aborted) return;
    if (asset) {
      const end = await addAsset(
        editor,
        assetId,
        asset.kind === "audio" ? place : { ...place, ms },
      );
      if (asset.kind !== "audio") ms = end ?? ms;
    } else {
      editor.getState().say(`${name} was not added. The library says why.`, "error");
    }
    view.setState((s) => ({ arriving: s.arriving.filter((a) => a.assetId !== assetId) }));
  }
}

/** Dropping media from the library, or files from the computer. The line shows where it will start. */
export function useDrop(scroller: React.RefObject<HTMLDivElement | null>) {
  const editor = useEditorStore();
  const queries = useQueryClient();
  const snap = useRef<ReturnType<typeof createSnapper> | null>(null);
  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => {
      leaving.current.abort();
      view.setState({ arriving: [] });
    };
  }, []);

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
      const { types } = e.dataTransfer;
      if (!types.includes(ASSET_DRAG_TYPE) && !types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      view.setState({ snapMs: placeOf(e).ms });
    },
    onDragLeave(e: DragEvent) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) stop();
    },
    onDrop(e: DragEvent) {
      const data = e.dataTransfer.getData(ASSET_DRAG_TYPE);
      const dropped = [...e.dataTransfer.files];
      if (!data && !dropped.length) return stop();
      e.preventDefault();
      const place = placeOf(e);
      stop();
      if (data) void addAsset(editor, JSON.parse(data).assetId, place);
      else void addDropped(editor, queries, dropped, place, leaving.current.signal);
    },
  };
}
