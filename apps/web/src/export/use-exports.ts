import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { useAssets } from "../dock/assets.ts";
import { ApiError, api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { dropOldAnswer, readAgain } from "../lib/queries.ts";
import { toast } from "../ui/toast.tsx";
import { downloadFrom } from "./save-file.ts";

export type Export = InferResponseType<
  (typeof api.projects)[":id"]["exports"]["$get"],
  200
>[number];

export const isActive = ({ status }: Export) => status === "queued" || status === "running";

export const download = (assetId: string) => downloadFrom(`/api/assets/${assetId}/download`);

/** Whether the finished file was deleted since. */
export function useIsDeleted(projectId: string, assetId: string | null): boolean {
  const { data: assets } = useAssets(projectId);
  // The library lists the newest files only, so ask before saying that one is gone.
  const { error } = useQuery({
    queryKey: ["asset", assetId],
    queryFn: () => read(api.assets[":id"].$get({ param: { id: assetId! } })),
    enabled: assetId !== null && assets !== undefined && !assets.some((a) => a.id === assetId),
    retry: false,
  });
  return error instanceof ApiError && error.status === 404;
}
const keyOf = (projectId: string) => ["exports", projectId];

/**
 * This project's exports, newest first. Events keep them up to date in its editor; `ask` is for a
 * page with many projects, which cannot listen to each.
 */
export const useExports = (projectId: string, ask = false) =>
  useQuery({
    queryKey: keyOf(projectId),
    queryFn: () => read(api.projects[":id"].exports.$get({ param: { id: projectId }, query: {} })),
    refetchInterval: ({ state }) => ask && !!state.data?.some(isActive) && 2000,
  });

/** Follows the exports for as long as the project is open, and says when one is ready. */
export function useExportNews(projectId: string) {
  const queries = useQueryClient();
  useEffect(() => {
    const queryKey = keyOf(projectId);
    const again = () => void readAgain(queries, queryKey);
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          if (event.type !== "export") return;
          const news = event as unknown as Export & { result?: { assetId?: string } };
          const known = queries.getQueryData<Export[]>(queryKey);
          const before = known?.find((e) => e.id === news.id);
          if (!known || !before)
            // Progress comes often, and must not keep a slow first read from ever arriving.
            return news.status === "running" ? queries.invalidateQueries({ queryKey }) : again();
          const { status, progress, message, error } = news;
          const assetId = news.result?.assetId ?? before.assetId;
          const after = { ...before, status, progress, message, error, assetId };
          queries.setQueryData<Export[]>(
            queryKey,
            known.map((e) => (e.id === news.id ? after : e)),
          );
          if (status !== "running") dropOldAnswer(queries, queryKey);
          if (status === "succeeded" && isActive(before) && assetId)
            toast("Your export is ready.", {
              action: { label: "Download", run: () => download(assetId) },
            });
          if (status === "failed" && isActive(before))
            toast(`The export failed. ${error ?? "Try again."}`, { kind: "error" });
        },
      },
      again,
    );
  }, [queries, projectId]);
}
