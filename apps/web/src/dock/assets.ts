import type { AssetRef } from "@picassio/core";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import type { ServerEvent } from "../lib/events.ts";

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
}

/**
 * Shows work that was just started. Its events can come before this answer and say more, such as
 * that it failed, so what is known already stays.
 */
export function applyStarted(queries: QueryClient, asset: Asset) {
  const lists = queries.getQueriesData<Asset[]>({ queryKey: ["assets"] });
  if (!lists.some(([, list]) => list?.some((a) => a.id === asset.id))) applyAsset(queries, asset);
}

export function applyAssetEvent(queries: QueryClient, event: ServerEvent) {
  const asset = event as unknown as Asset;
  applyAsset(queries, asset);
  // The timeline stops asking for a strip or sound shape that takes minutes to make.
  for (const file of asset.files) {
    const queryKey = ["asset-file", asset.id, file];
    if (queries.getQueryState(queryKey)?.status === "error") {
      void queries.invalidateQueries({ queryKey });
    }
  }
}

export const fileUrl = (assetId: string, file: PreviewFile) =>
  `/api/assets/${assetId}/files/${file}`;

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
