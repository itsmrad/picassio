import type { AssetRef } from "@picassio/core";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import type { ServerEvent } from "../lib/events.ts";
import { dropOldAnswer } from "../lib/queries.ts";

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
  });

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

export const applyAssetEvent = (queries: QueryClient, event: ServerEvent) =>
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
