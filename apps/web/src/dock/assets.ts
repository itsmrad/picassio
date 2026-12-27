import type { AssetRef } from "@picassio/core";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { api, read } from "../lib/api.ts";
import type { ServerEvent } from "../lib/events.ts";

type Listed = InferResponseType<typeof api.assets.$get>[number];
export type PreviewFile = "original" | "proxy" | "thumb" | "strip" | "peaks";
export type Asset = Omit<Listed, "files"> & { files: PreviewFile[] };

/** Set on a drag from the library. The data is `{ assetId }` as JSON. */
export const ASSET_DRAG_TYPE = "application/x-picassio-asset";

const EVERYTHING = "everything";
const keyOf = (projectId: string | null) => ["assets", projectId ?? EVERYTHING] as const;

/** Lists carry `files` as a map, events and our copies as a list of names. */
const normal = (asset: Omit<Listed, "files"> & { files: object }): Asset => ({
  ...asset,
  files: (Array.isArray(asset.files) ? asset.files : Object.keys(asset.files)) as PreviewFile[],
});

// shortcut: the server lists the newest 500 files. Add paging when someone has more.
/** Media added in one project, or with `null` everything the person has. */
export const useAssets = (projectId: string | null) =>
  useQuery({
    queryKey: keyOf(projectId),
    queryFn: async () => {
      const query = projectId ? { projectId } : {};
      return (await read(api.assets.$get({ query }))).map(normal);
    },
  });

/** Puts a new or changed asset into every list it belongs to. */
export function applyAsset(queries: QueryClient, changed: Parameters<typeof normal>[0]) {
  const asset = normal(changed);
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

export const applyAssetEvent = (queries: QueryClient, event: ServerEvent) =>
  applyAsset(queries, event as unknown as Asset);

export const fileUrl = (assetId: string, file: PreviewFile) =>
  `/api/assets/${assetId}/files/${file}`;

export const refOf = (asset: Asset): AssetRef => {
  const { id, kind, name, durationMs, width, height, hasAudio } = asset;
  return { id, kind, name, durationMs, width, height, hasAudio };
};
