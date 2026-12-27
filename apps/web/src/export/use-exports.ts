import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { useEffect } from "react";
import { api, read } from "../lib/api.ts";
import { listen } from "../lib/events.ts";
import { toast } from "../ui/toast.tsx";

export type Export = InferResponseType<
  (typeof api.projects)[":id"]["exports"]["$get"],
  200
>[number];

export const isActive = ({ status }: Export) => status === "queued" || status === "running";
export const download = (assetId: string) =>
  window.location.assign(`/api/assets/${assetId}/download`);
const keyOf = (projectId: string) => ["exports", projectId];

/** This project's exports, newest first, kept up to date by events. */
export const useExports = (projectId: string) =>
  useQuery({
    queryKey: keyOf(projectId),
    queryFn: () => read(api.projects[":id"].exports.$get({ param: { id: projectId } })),
  });

/** Follows the exports for as long as the project is open, and says when one is ready. */
export function useExportNews(projectId: string) {
  const queries = useQueryClient();
  useEffect(() => {
    const queryKey = keyOf(projectId);
    const again = () => void queries.invalidateQueries({ queryKey });
    return listen(
      projectId,
      {
        job: (event) => {
          // The kind of job takes the place of the kind of event.
          if (event.type !== "export") return;
          const news = event as unknown as Export & { result?: { assetId?: string } };
          const known = queries.getQueryData<Export[]>(queryKey);
          const before = known?.find((e) => e.id === news.id);
          if (!known || !before) return again();
          const { status, progress, message, error } = news;
          const assetId = news.result?.assetId ?? before.assetId;
          const after = { ...before, status, progress, message, error, assetId };
          queries.setQueryData<Export[]>(
            queryKey,
            known.map((e) => (e.id === news.id ? after : e)),
          );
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
