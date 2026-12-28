import type { AssetRef } from "@picassio/core";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { api, read } from "../lib/api.ts";
import { listen, type ServerEvent } from "../lib/events.ts";
import { dropOldAnswer, readAgain } from "../lib/queries.ts";
import type { Role } from "../people/roles.ts";

type Listed = InferResponseType<typeof api.assets.$get>[number];
export type PreviewFile = Listed["files"][number];
/** `deletedAt` comes only with events: lists leave removed files out. */
export type Asset = Listed & { deletedAt?: string | null };

const EVERYTHING = "everything";
const keyOf = (projectId: string | null) => ["assets", projectId ?? EVERYTHING] as const;

// shortcut: the server lists the newest 500 files. Add paging when someone has more.
/** Media added or used in one project, or with `null` everything the person has. */
export const useAssets = (projectId: string | null) =>
  useQuery({
    queryKey: keyOf(projectId),
    queryFn: (): Promise<Asset[]> =>
      read(api.assets.$get({ query: projectId ? { projectId } : {} })),
    // The news that a file is ready can get lost, and nobody should wait for it for ever.
    refetchInterval: ({ state }) => !!state.data?.some(isPreparing) && 5000,
  });

/** An upload that has arrived. Unlike what is generated or fetched, it is ready within seconds. */
export const isPreparing = ({ status, source, sizeBytes }: Asset) =>
  status === "processing" && source === "upload" && sizeBytes > 0;

/**
 * Waits until an asset is ready or has failed. null when it was removed, or when `signal` says that
 * nobody waits any more.
 */
export function whenReady(
  queries: QueryClient,
  projectId: string,
  assetId: string,
  signal: AbortSignal,
): Promise<Asset | null> {
  const cache = queries.getQueryCache();
  let listed = false;
  return new Promise((resolve) => {
    const done = (asset: Asset | null) => {
      stop();
      signal.removeEventListener("abort", check);
      resolve(asset);
    };
    const check = () => {
      if (signal.aborted) return done(null);
      const list = queries.getQueryData<Asset[]>(keyOf(projectId));
      if (!list) return;
      const asset = list.find((a) => a.id === assetId);
      if (asset?.status === "ready" || asset?.status === "failed") return done(asset);
      if (listed && !asset) return done(null);
      listed ||= !!asset;
    };
    const stop = cache.subscribe(check);
    signal.addEventListener("abort", check);
    check();
  });
}

/** Whether a video from a link is still being fetched. It has no size before it is here. */
export const isBeingFetched = ({
  status,
  source,
  sizeBytes,
}: Pick<Asset, "status" | "source" | "sizeBytes">) =>
  status === "processing" && source === "upload" && !sizeBytes;

/** Films that are on the timeline and will not get any better by themselves. */
export function failedFilms(
  assets: Asset[],
  tracks: { clips: { type: string; assetId?: string }[] }[],
): Asset[] {
  const used = new Set(tracks.flatMap((t) => t.clips.map((clip) => clip.assetId)));
  return assets.filter((a) => a.film && a.error && used.has(a.id));
}

/** Puts a new or changed asset into every list it belongs to. */
export function applyAsset(queries: QueryClient, asset: Asset) {
  for (const [key, list] of queries.getQueriesData<Asset[]>({ queryKey: ["assets"] })) {
    if (!list) continue;
    const known = list.some((a) => a.id === asset.id);
    const next = asset.deletedAt
      ? list.filter((a) => a.id !== asset.id)
      : known
        ? list.map((a) => (a.id === asset.id ? { ...a, ...asset } : a))
        : key[1] === EVERYTHING || key[1] === asset.projectId
          ? [asset, ...list]
          : list;
    queries.setQueryData(key, next);
  }
  dropOldAnswer(queries, ["assets"]);
}

/**
 * Shows work that was just started. Its events can come before this answer and say more, such as
 * that it failed, so what is known already stays.
 */
export function applyStarted(queries: QueryClient, asset: Asset) {
  const lists = queries.getQueriesData<Asset[]>({ queryKey: ["assets"] });
  if (!lists.some(([, list]) => list?.some((a) => a.id === asset.id))) applyAsset(queries, asset);
}

/** Keeps the lists right while a project is open, also for somebody who may only look. */
export function useAssetNews(projectId: string) {
  const queries = useQueryClient();
  useEffect(
    () =>
      listen(
        projectId,
        { asset: (event) => applyAssetEvent(queries, event) },
        () => void readAgain(queries, ["assets"]),
      ),
    [projectId, queries],
  );
}

/**
 * What this person may do with a file here. One that somebody brought from another project of theirs
 * is only theirs to change. Only who added a file, or the project's owner, deletes it. The server
 * has the same rules.
 */
export function rightsTo(
  asset: Pick<Asset, "ownerId" | "projectId">,
  { me, role, projectId }: { me?: string; role: Role; projectId: string },
) {
  const isMine = asset.ownerId === me;
  const isOfThisProject = asset.projectId === projectId;
  return {
    isMine,
    mayChange: isMine || isOfThisProject,
    mayDelete: isMine || (isOfThisProject && role === "owner"),
  };
}

const applyAssetEvent = (queries: QueryClient, event: ServerEvent) =>
  applyAsset(queries, event as unknown as Asset);

export const fileUrl = (assetId: string, file: PreviewFile) =>
  `/api/assets/${assetId}/files/${file}`;

/** Whether a picture has see-through parts, like a sticker. */
export async function isSeeThrough({ id, mime }: Asset): Promise<boolean> {
  if (mime !== "image/png" && mime !== "image/webp") return false;
  const response = await fetch(fileUrl(id, "original"));
  const picture = await createImageBitmap(await response.blob());
  const size = 64;
  const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
  ctx.drawImage(picture, 0, 0, size, size);
  picture.close();
  const { data } = ctx.getImageData(0, 0, size, size);
  return data.some((value, i) => i % 4 === 3 && value < 250);
}

/** What `useAssets` knows about the files of a project. */
export interface Known {
  data?: Asset[];
  isPending: boolean;
}

/**
 * The first of these files that can be asked for now. An asset can be used before all its previews
 * are made: the list then says when each one arrives. Assets that are not in it are from elsewhere,
 * and complete.
 */
export function madeFile(
  { data, isPending }: Known,
  assetId: string,
  wanted: PreviewFile[],
): PreviewFile | undefined {
  if (isPending) return undefined;
  const listed = data?.find((asset) => asset.id === assetId);
  return listed ? wanted.find((name) => listed.files.includes(name)) : wanted[0];
}

export const refOf = (asset: Asset): AssetRef => {
  const { id, kind, name, durationMs, width, height, hasAudio } = asset;
  return { id, kind, name, durationMs, width, height, hasAudio };
};
