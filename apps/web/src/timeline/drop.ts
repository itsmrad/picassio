import { type AssetKind, type AssetRef, clipEnd, findClip } from "@picassio/core";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useEffect, useRef } from "react";
import { type Asset, whenReady } from "../dock/assets.ts";
import { fitIn } from "../dock/fit.ts";
import { addFiles, mediaType, sayProblems, useUploads } from "../dock/uploads.ts";
import { playback } from "../editor/playback.ts";
import { type Editor, useEditorStore } from "../editor/store.ts";
import { api, read } from "../lib/api.ts";
import { isTyping } from "../ui/shortcuts.ts";
import { toast } from "../ui/toast.tsx";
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

/**
 * Adds media at a place on the timeline and selects it. `late`: the person went on with something
 * else meanwhile, and keeps what they type in or selected. Returns the end of the new clip.
 */
async function addAsset(
  editor: Editor,
  assetId: string,
  place: DropPlace,
  late = false,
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
  const { doc, selection, commit, select } = editor.getState();
  const placed = placeAsset(doc, asset, { ...place, closeGaps: view.getState().closeGaps });
  const { ops, notice } = fitIn(doc, asset, placed.ops);
  if (!commit(`Add ${asset.name}`.slice(0, 200), ops)) return;
  if (!late || (!selection.length && !isTyping())) select(placed.ids);
  if (notice) say(notice);
  const added = findClip(editor.getState().doc, placed.ids[0]!);
  return added ? clipEnd(added.clip) : undefined;
}

/** Ends when the project is closed. */
let open = new AbortController();

/** Dropped files find their place for as long as the project is open, also while no timeline shows. */
export const useDroppedFiles = () =>
  useEffect(() => {
    open = new AbortController();
    return () => {
      open.abort();
      view.setState({ arriving: [] });
    };
  }, []);

/** For somebody who may only look. Without this, the browser would leave the page to open the file. */
export const useNoFiles = () =>
  useEffect(() => {
    const refuse = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    return () => window.removeEventListener("dragover", refuse);
  }, []);

/** Waits for a dropped file. Returns a sentence when it will not come. */
async function arrival(
  queries: QueryClient,
  projectId: string,
  { assetId, name }: Arriving,
  closed: AbortSignal,
): Promise<Asset | string> {
  const stopped = new AbortController();
  const forget = useUploads.subscribe(({ uploads }) => {
    if (uploads[assetId]?.state === "failed") stopped.abort();
  });
  const signal = AbortSignal.any([closed, stopped.signal]);
  const asset = await whenReady(queries, projectId, assetId, signal);
  forget();
  if (asset?.status === "ready") return asset;
  const why = stopped.signal.aborted
    ? useUploads.getState().uploads[assetId]?.error
    : asset
      ? asset.error
      : "It was deleted.";
  return `${name} was not added. ${why ?? "Upload it again."}`;
}

/**
 * Uploads files dropped from the computer and adds each one where it was dropped: first the
 * pictures, one after another in their order, then sound, which starts there and ends with them.
 */
async function addDropped(
  editor: Editor,
  queries: QueryClient,
  dropped: File[],
  place: DropPlace,
  closed: AbortSignal,
) {
  const { projectId, doc } = editor.getState();
  const files: { assetId: string; arrived: Promise<Asset | string> }[] = [];
  const hovered = doc.tracks.find((t) => t.id === place.trackId);
  const problems = await addFiles(dropped, projectId, (assetId, file) => {
    if (closed.aborted) return;
    const kind = mediaType(file)!.split("/")[0] as AssetKind;
    // How long it is shows only once it is here. Until then a guess is good enough for the row.
    const track =
      hovered && accepts(hovered, kind)
        ? hovered
        : doc.tracks.find((t) => t.role === (kind === "audio" ? "music" : "main"));
    const arriving = { assetId, name: file.name, trackId: track?.id ?? "", ms: place.ms };
    files.push({ assetId, arrived: arrival(queries, projectId, arriving, closed) });
    view.setState((s) => ({ arriving: [...s.arriving, arriving] }));
  });
  if (closed.aborted) return;
  sayProblems(problems);

  const landed = (assetId: string) =>
    view.setState((s) => ({ arriving: s.arriving.filter((a) => a.assetId !== assetId) }));
  const sounds: string[] = [];
  let { ms } = place;
  for (const { assetId, arrived } of files) {
    const asset = await arrived;
    if (closed.aborted) return;
    if (typeof asset === "string") toast(asset, { kind: "error" });
    else if (asset.kind === "audio") {
      sounds.push(assetId);
      continue;
    } else ms = (await addAsset(editor, assetId, { ...place, ms }, true)) ?? ms;
    landed(assetId);
  }
  for (const assetId of sounds) {
    if (closed.aborted) return;
    await addAsset(editor, assetId, place, true);
    landed(assetId);
  }
}

/** Dropping media from the library, or files from the computer. The line shows where it will start. */
export function useDrop(scroller: React.RefObject<HTMLDivElement | null>) {
  const editor = useEditorStore();
  const queries = useQueryClient();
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
      else void addDropped(editor, queries, dropped, place, open.signal);
    },
  };
}
